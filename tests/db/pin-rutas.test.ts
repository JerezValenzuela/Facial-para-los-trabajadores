/**
 * Rutas REALES del kiosco y acciones REALES del panel contra el Supabase de pruebas local:
 * reconocer → PIN → foto → marcar. Datos ficticios; nada sale de este equipo.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, face, NO_ADMIN, noise, samples, type Seeded, seedWorkers, toward } from "./pin-datos";
import { LOCAL_KEYS, type LocalSupabase, startLocalSupabase } from "./supabase-local";

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (o) => ({ ...(await o<typeof import("next/server")>()), after: () => undefined }));
/** Quién tiene la sesión abierta en el panel. */
const login = { token: null as string | null };
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => {
    const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, LOCAL_KEYS.publishable, {
      global: { headers: login.token ? { Authorization: `Bearer ${login.token}` } : {} }, auth: { persistSession: false },
    });
    const getUser = c.auth.getUser.bind(c.auth);
    c.auth.getUser = (() => (login.token ? getUser(login.token) : Promise.resolve({ data: { user: null }, error: null }))) as typeof c.auth.getUser;
    return c;
  },
}));

let sb: LocalSupabase;
let w: Seeded;
let photo: { thumbnail: string; scene: string };
const IP = "190.0.0.10";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159.0";
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await sb.db.query<T>(sql, p)).rows;

/** Foto "real" distinta cada vez (con textura), como la que envía el kiosco. */
async function jpeg(width: number, height: number, kind: "real" | "negra" = "real"): Promise<string> {
  const base = sharp({ create: { width, height, channels: 3, background: kind === "real" ? { r: 120, g: 110, b: 100 } : "black", ...(kind === "real" ? { noise: { type: "gaussian", mean: 120, sigma: 60 } } : {}) } });
  return `data:image/jpeg;base64,${(await base.jpeg({ quality: 40 }).toBuffer()).toString("base64")}`;
}
const freshPhoto = async () => ({ thumbnail: await jpeg(160, 160), scene: await jpeg(480, 360) });

type Res = { status: number; body: Record<string, unknown> & { pin?: { session: string }; code?: string; ticket?: string } };
const ROUTES = {
  "frontal": () => import("@/app/api/kiosk/frontal/route"),
  "identify": () => import("@/app/api/kiosk/identify/route"),
  "challenge": () => import("@/app/api/kiosk/challenge/route"),
  "mark": () => import("@/app/api/kiosk/mark/route"),
  "pin/refine": () => import("@/app/api/kiosk/pin/refine/route"),
  "pin/verify": () => import("@/app/api/kiosk/pin/verify/route"),
  "pin/photo": () => import("@/app/api/kiosk/pin/photo/route"),
  "pin/cancel": () => import("@/app/api/kiosk/pin/cancel/route"),
  permission: () => import("@/app/api/kiosk/permission/route"),
};
async function call(route: keyof typeof ROUTES, body: unknown, over: { ip?: string; ua?: string } = {}): Promise<Res> {
  const mod = await ROUTES[route]();
  const res = await mod.POST(new Request(`http://x/api/kiosk/${route}`, { method: "POST", body: JSON.stringify({ branchCode: "pucara", ...(body as object) }), headers: { "x-real-ip": over.ip ?? IP, "x-forwarded-for": over.ip ?? IP, "user-agent": over.ua ?? UA } }));
  return { status: res.status, body: (await res.json()) as Res["body"] };
}
const near = (v: number[], amount: number, n = 3, seed = 50) => Array.from({ length: n }, (_, i) => noise(v, amount, seed + i));
/** Rostro a medio camino entre Ana y Beatriz: imposible saber quién es. */
const middle = () => toward(w.faces.ana, w.faces.bea, 0.2);
const look = (v: number[], branch = "pucara") => call("frontal", { descriptors: near(v, 0.03), ...photo, branchCode: branch });

async function openPin(v = middle()) {
  const seen = await look(v);
  expect(seen.body.code).toBe("ambiguo");
  const session = seen.body.pin!.session;
  const refined = await call("pin/refine", { session, descriptors: near(v, 0.03, 3, 70), ...photo });
  return { session, refined };
}
const typePin = (session: string, pin: string, over = {}) => call("pin/verify", { session, pin }, over);
const takePhoto = async (session: string, v = middle(), over: Partial<typeof photo> = {}) =>
  call("pin/photo", { session, descriptors: near(v, 0.03, 2, 90), ...(await freshPhoto()), ...over });
const press = (ticket: string, eventType: string) => call("mark", { ticket, eventType });

/** Fotos de marcaciones guardadas (las de `intentos/` son las del rostro ambiguo, como siempre). */
const eventPhotos = () => [...sb.files.keys()].filter((k) => k.startsWith("eventos/")).length;

async function signIn(user: string | null) {
  if (!user) return void (login.token = null);
  const u = sb.users.find((x) => x.id === user)!;
  const r = await fetch(`${sb.url}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: LOCAL_KEYS.publishable }, body: JSON.stringify({ email: u.email, password: u.password }) });
  login.token = ((await r.json()) as { access_token: string }).access_token;
}
const admin = () => import("@/app/dashboard/configuracion-asistencia/actions");
/** Activa el PIN y el trabajador lo crea con su autorización de un solo uso. */
async function givePin(id: string, pin: string) {
  const a = await admin();
  expect(await a.setPinEnabledAction(id, true)).toMatchObject({ ok: true });
  const s = await a.startPinSetupAction(id);
  if (!s.ok) throw new Error(s.error);
  return a.savePinAction({ employeeId: id, pin, confirm: pin, token: s.data!.token });
}

beforeAll(async () => {
  sb = await startLocalSupabase({ skip: ["20261214000020_calendario_laboral.sql"] });
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: sb.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_KEYS.publishable, SUPABASE_SECRET_KEY: LOCAL_KEYS.secret,
    DEV_MODE: "true", CRON_SECRET: "x".repeat(40), PIN_PEPPER: "clave-de-pruebas-".repeat(3),
  });
  await sb.addUser({ id: ADMIN, email: "admin@prueba.test", password: "clave-ficticia-1" });
  await sb.addUser({ id: NO_ADMIN, email: "otro@prueba.test", password: "clave-ficticia-2" });
  await q("insert into public.admin_users (user_id, email) values ($1, 'admin@prueba.test')", [ADMIN]);
  w = await seedWorkers(sb.db);
}, 120_000);
afterAll(() => sb.stop());

beforeEach(async () => {
  await q("delete from public.attendance_events");
  await q("delete from public.kiosk_challenges");
  await q("delete from public.employee_pins");
  await q("delete from public.failed_attempts");
  await q("delete from public.rate_limits");
  await q("delete from public.face_similarity_authorizations");
  sb.files.clear();
  sb.fail.upload = 0;
  photo = await freshPhoto();
  await signIn(ADMIN);
  const { invalidateSettingsCache } = await import("@/lib/settings");
  invalidateSettingsCache();
});

describe("reconocimiento sin PIN", () => {
  it("14 · rostro claro: se identifica normal, sin pedir PIN, aunque tenga una persona parecida", async () => {
    await givePin(w.ids.ana, "1111");
    const r = await look(w.faces.ana);
    expect(r.body).toMatchObject({ ok: true, status: "identified", employee: { firstName: "Ana" } });
    expect((await press(r.body.ticket!, "ENTRADA")).status).toBe(200);
    expect(await q("select identification_method m, identification_reason r from public.attendance_events")).toEqual([{ m: "facial", r: null }]);
  });
  it("45 · trabajador sin parecidos ni PIN: todo igual que antes", async () => {
    const r = await look(noise(w.faces.carlos, 0.3, 3));
    expect(r.body).toMatchObject({ status: "identified", employee: { firstName: "Carlos" } });
    expect(await q("select 1 from public.kiosk_pin_sessions")).toHaveLength(0);
  });
  it("26 · rostro desconocido: rechazo habitual y sin opción de PIN", async () => {
    await givePin(w.ids.ana, "1111");
    const r = await look(face(77));
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("desconocido");
    expect(r.body.pin).toBeUndefined();
  });
  it("27 · sin rostro no hay nada que enviar: el servidor lo rechaza", async () => {
    expect((await call("frontal", { descriptors: [], ...photo })).status).toBe(400);
  });
  it("46 · ambiguo entre dos personas SIN PIN: se rechaza y no se asigna a nadie por descarte", async () => {
    const { refined } = await openPin();
    expect(refined.body.code).toBe("ambiguo");
    expect(await q("select 1 from public.kiosk_challenges where identified_at is not null")).toHaveLength(0);
  });
  it("47 · aparentemente claro pero dudoso: solo Beatriz bajo el umbral y Ana justo encima → no marca, pide confirmar", async () => {
    await givePin(w.ids.ana, "1111");
    // Un punto alejado de las dos: ~0,46 de Beatriz y ~0,51 de Ana. La regla antigua habría elegido a Beatriz.
    const v = noise(toward(w.faces.ana, w.faces.bea, 0.26), 0.43, 5);
    const [bea, ana] = await q<{ employee_id: string; distance: number }>("select * from public.kiosk_match_face($1, 2, $2)", [`[${v.join(",")}]`, w.puc]);
    expect([bea.employee_id, ana.employee_id]).toEqual([w.ids.bea, w.ids.ana]);
    expect(bea.distance).toBeLessThan(0.5);
    expect(ana.distance).toBeGreaterThan(0.5);
    const r = await call("frontal", { descriptors: [v, v, v], ...photo });
    expect(r.body.code).toBe("ambiguo");
    expect(r.body.pin).toBeDefined();
  });
  it("las capturas extra resuelven sin PIN cuando la primera fue mala", async () => {
    await givePin(w.ids.ana, "1111");
    const first = await look(toward(w.faces.ana, w.faces.bea, 0.17));
    const r = await call("pin/refine", { session: first.body.pin!.session, descriptors: near(w.faces.ana, 0.03), ...photo });
    expect(r.body).toMatchObject({ status: "identified", employee: { firstName: "Ana" } });
    expect((await press(r.body.ticket!, "ENTRADA")).status).toBe(200);
    expect(await q("select identification_method m from public.attendance_events")).toEqual([{ m: "facial" }]);
  });
  it("las capturas extra no sirven para cambiar de persona ni para repetir", async () => {
    const first = await look(middle());
    const session = first.body.pin!.session;
    expect((await call("pin/refine", { session, descriptors: near(w.faces.carlos, 0.03), ...photo })).status).toBe(422);
    expect((await call("pin/refine", { session, descriptors: near(w.faces.ana, 0.03), ...photo })).body.code).toBe("ambiguo");
  });
});

describe("PIN con foto", () => {
  it("15, 16 · ambiguo → PIN correcto → foto → marcación con evidencia y mismas reglas", async () => {
    await givePin(w.ids.ana, "1111");
    await givePin(w.ids.bea, "2222");
    const { session, refined } = await openPin();
    expect(refined.body.code).toBe("pin_requerido");
    expect(JSON.stringify(refined.body)).not.toMatch(/Ana|Beatriz/); // no revela candidatos
    expect((await typePin(session, "2222")).body).toEqual({ ok: true });
    // El PIN solo no identifica: todavía no existe un ticket utilizable.
    expect(await q("select 1 from public.kiosk_challenges where identified_at is not null")).toHaveLength(0);
    const done = await takePhoto(session);
    expect(done.body).toMatchObject({ status: "identified", employee: { firstName: "Beatriz" } });
    expect((await press(done.body.ticket!, "ENTRADA")).status).toBe(200);
    const [e] = await q<{ employee_id: string; m: string; r: string; a: string; b: string }>("select employee_id, identification_method m, identification_reason r, evidence_path a, scene_path b from public.attendance_events");
    expect(e).toMatchObject({ employee_id: w.ids.bea, m: "pin_foto", r: "coincidencia_ambigua" });
    expect(sb.files.has(e.a) && sb.files.has(e.b)).toBe(true);
    // El rostro temporal de la sesión ya no se conserva.
    expect(await q("select descriptor from public.kiosk_pin_sessions")).toEqual([{ descriptor: null }]);
  });
  it("40, 41 · entrada, almuerzo, regreso y salida con PIN respetan el orden obligatorio", async () => {
    await givePin(w.ids.ana, "0000");
    for (const [i, ev] of ["ENTRADA", "SALIDA_ALMUERZO", "REGRESO_ALMUERZO", "SALIDA_FINAL"].entries()) {
      // Retrocede lo ya marcado para no chocar con la espera entre marcaciones ni con la regla de las 12:30.
      await q("update public.attendance_events set occurred_at = (date_trunc('day', now() at time zone 'America/Guayaquil') + make_interval(mins => $1)) at time zone 'America/Guayaquil' where occurred_at > now() - interval '1 minute'", [i]);
      await q("delete from public.rate_limits");
      const { session } = await openPin();
      await typePin(session, "0000");
      const done = await takePhoto(session);
      expect(done.body.status, ev).toBe("identified");
      if (i === 0) expect((await press(done.body.ticket!, "REGRESO_ALMUERZO")).body.code).toBe("fuera_de_orden");
      expect((await press(done.body.ticket!, ev)).status, ev).toBe(200);
    }
    expect(await q("select count(*)::int n from public.attendance_events where identification_method = 'pin_foto'")).toEqual([{ n: 4 }]);
  });
  it("42 · la entrada con PIN calcula atraso y tolerancia igual que con el rostro, y también sirve para pedir permiso", async () => {
    await givePin(w.ids.ana, "1111");
    const face1 = await press((await look(w.faces.ana)).body.ticket!, "ENTRADA");
    await q("delete from public.attendance_events");
    const { session } = await openPin();
    await typePin(session, "1111");
    const pin1 = await press((await takePhoto(session)).body.ticket!, "ENTRADA");
    // Mismo mensaje (a tiempo o atraso); puede diferir en un minuto si cambia el reloj entre ambas.
    const kind = (r: Res) => String(r.body.info).replace(/[0-9]+/g, "#");
    expect(kind(pin1)).toBe(kind(face1));
    expect(pin1.body.warn).toBe(face1.body.warn);
    await q("delete from public.attendance_events");
    const other = await openPin();
    await typePin(other.session, "1111");
    const ticket = (await takePhoto(other.session)).body.ticket!;
    expect(await call("permission", { ticket, kind: "horas", hours: 2, startTime: "08:00" })).toMatchObject({ status: 200 });
    expect(await q("select identification_method m, evidence_path is not null p from public.permissions")).toEqual([{ m: "pin_foto", p: true }]);
    await q("delete from public.permissions");
  });
  it("38 · la limpieza diaria que ya existe borra también las fotos del PIN al pasar el plazo de Configuración, y nada más", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    await typePin(session, "1111");
    await press((await takePhoto(session)).body.ticket!, "ENTRADA");
    const [recent] = await q<{ a: string }>("select evidence_path a from public.attendance_events");
    const old = "eventos/2026-01-10/pin-vieja.jpg";
    sb.files.set(old, Buffer.from("x"));
    await q("insert into public.attendance_events (employee_id, branch_id, event_type, occurred_at, work_date, evidence_path, identification_method) values ($1, $2, 'ENTRADA', '2026-01-10T12:00:00Z', '2026-01-10', $3, 'pin_foto')", [w.ids.ana, w.puc, old]);
    const { GET } = await import("@/app/api/cron/limpieza/route");
    expect((await GET(new Request("http://x"))).status).toBe(401);
    const r = (await (await GET(new Request("http://x", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }))).json()) as Record<string, unknown>;
    expect(r).toMatchObject({ ok: true, miniaturas_borradas: 1 });
    expect(sb.files.has(old)).toBe(false);
    expect(sb.files.has(recent.a)).toBe(true);
    expect(await q("select work_date::text d, evidence_path is null sin_foto, identification_method m from public.attendance_events order by 1 limit 1")).toEqual([{ d: "2026-01-10", sin_foto: true, m: "pin_foto" }]);
  });
  it("33 · no permite marcar dos veces: ni con el mismo ticket ni dentro de la espera", async () => {
    await givePin(w.ids.ana, "1111");
    const one = await openPin();
    await typePin(one.session, "1111");
    const done = await takePhoto(one.session);
    expect((await press(done.body.ticket!, "ENTRADA")).status).toBe(200);
    expect((await press(done.body.ticket!, "SALIDA_FINAL")).status).toBe(409);
    const two = await openPin();
    await typePin(two.session, "1111");
    const files = eventPhotos();
    expect((await takePhoto(two.session)).body.status).toBe("cooldown");
    expect(eventPhotos()).toBe(files); // no guarda foto si no se puede marcar
    expect(await q("select 1 from public.attendance_events")).toHaveLength(1);
  });
  it("12 · PIN con ceros iniciales", async () => {
    await givePin(w.ids.ana, "0007");
    const { session } = await openPin();
    expect((await typePin(session, "7")).status).toBe(400);
    expect((await typePin(session, "0007")).body.ok).toBe(true);
  });
  it("8 · solo una con PIN: únicamente ella puede confirmar; a la otra no se le asigna nada", async () => {
    await givePin(w.ids.ana, "1111");
    const { session, refined } = await openPin();
    expect(refined.body.code).toBe("pin_requerido");
    expect((await typePin(session, "9999")).body.code).toBe("pin_incorrecto");
    expect(await q("select 1 from public.kiosk_challenges where employee_id is not null")).toHaveLength(0);
  });
  it("25 · el PIN de alguien ajeno a la coincidencia no sirve", async () => {
    await givePin(w.ids.ana, "1111");
    await givePin(w.ids.carlos, "3333");
    const { session } = await openPin();
    expect((await typePin(session, "3333")).body).toMatchObject({ code: "pin_incorrecto", remaining: 2 });
  });
});

describe("intentos y bloqueo", () => {
  it("17, 18, 19 · tres intentos → 5 minutos de pausa solo para esos candidatos; luego se recupera", async () => {
    await givePin(w.ids.ana, "1111");
    await givePin(w.ids.carlos, "3333");
    const { session } = await openPin();
    expect((await typePin(session, "9990")).body).toMatchObject({ code: "pin_incorrecto", remaining: 2 });
    expect((await typePin(session, "9991")).body).toMatchObject({ code: "pin_incorrecto", remaining: 1 });
    expect((await typePin(session, "9992")).body.code).toBe("pin_bloqueado");
    expect((await typePin(session, "1111")).body.ok).toBe(false); // ni el correcto entra ya
    const [lock] = await q<{ s: number }>("select extract(epoch from locked_until - now())::int s from public.employee_pins where employee_id = $1", [w.ids.ana]);
    expect(lock.s).toBeGreaterThan(290);
    expect(lock.s).toBeLessThanOrEqual(300);
    expect(await q("select locked_until l from public.employee_pins where employee_id = $1", [w.ids.carlos])).toEqual([{ l: null }]);
    // Otra sesión ambigua: el PIN sigue en pausa.
    expect((await openPin()).refined.body.code).toBe("ambiguo");
    // Pero su rostro claro marca normalmente.
    expect((await look(w.faces.ana)).body.status).toBe("identified");
    // Pasan los 5 minutos.
    await q("update public.employee_pins set locked_until = now() - interval '1 second' where employee_id = $1", [w.ids.ana]);
    const again = await openPin();
    expect((await typePin(again.session, "1111")).body.ok).toBe(true);
  });
  it("los intentos se suman aunque se abran sesiones nuevas", async () => {
    await givePin(w.ids.ana, "1111");
    const a = await openPin();
    await typePin(a.session, "9990");
    await typePin(a.session, "9991");
    await call("pin/cancel", { session: a.session });
    const b = await openPin();
    expect((await typePin(b.session, "9992")).body.code).toBe("pin_bloqueado");
  });
  it("en paralelo no se pueden probar más de 3 PIN por sesión", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    const r = await Promise.all(["9990", "9991", "9992", "9993", "1111"].map((p) => typePin(session, p)));
    expect(r.filter((x) => x.body.code === "pin_incorrecto" || x.body.ok).length).toBeLessThanOrEqual(3);
    expect((await q<{ attempts: number }>("select attempts from public.kiosk_pin_sessions"))[0].attempts).toBe(3);
  });
  it("el administrador puede desbloquear", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    for (const p of ["9990", "9991", "9992"]) await typePin(session, p);
    expect(await (await admin()).unlockPinAction(w.ids.ana)).toMatchObject({ ok: true });
    expect((await typePin((await openPin()).session, "1111")).body.ok).toBe(true);
  });
  it("limita las peticiones por equipo y registra los intentos sin el PIN escrito", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    await typePin(session, "8642");
    const logged = JSON.stringify(await q("select * from public.failed_attempts"));
    expect(logged).toContain("pin_incorrecto");
    expect(logged).not.toContain("8642");
    let limited = 0;
    for (let i = 0; i < 14; i++) if ((await typePin(randomUUID(), "0001")).status === 429) limited++;
    expect(limited).toBeGreaterThan(0);
  });
});

describe("foto obligatoria", () => {
  const verified = async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    await typePin(session, "1111");
    return session;
  };
  it("30 · foto negra, vacía, diminuta o que no es imagen: se rechaza y se puede reintentar", async () => {
    const session = await verified();
    const bad = [
      { scene: await jpeg(480, 360, "negra") }, { thumbnail: await jpeg(160, 160, "negra") }, { scene: await jpeg(100, 80) },
      { scene: `data:image/jpeg;base64,${Buffer.alloc(400, 65).toString("base64")}` }, { scene: photo.scene.replace("jpeg", "png") }, { scene: "" },
    ];
    for (const over of bad) expect((await takePhoto(session, middle(), over)).body.code).toBe("foto_invalida");
    expect(eventPhotos()).toBe(0);
    expect(await q("select 1 from public.kiosk_challenges where identified_at is not null")).toHaveLength(0);
    expect((await takePhoto(session)).body.status).toBe("identified");
  });
  it("28 · si otra persona se pone frente a la cámara después del PIN, no se confirma", async () => {
    const session = await verified();
    expect((await takePhoto(session, w.faces.carlos)).body.code).toBe("foto_invalida");
    expect(eventPhotos()).toBe(0);
    // Queda la miniatura del intento sospechoso para el administrador.
    expect(await q("select details->>'motivo' m, evidence_path is not null p from public.failed_attempts where reason = 'liveness_fallido'")).toEqual([{ m: "cambio_de_rostro_al_confirmar_pin", p: true }]);
  });
  it("32 · fallo de almacenamiento: no identifica, no deja fotos sueltas y permite reintentar", async () => {
    const session = await verified();
    sb.fail.upload = 1;
    const r = await takePhoto(session);
    expect(r.body.code).toBe("foto_no_guardada");
    expect(eventPhotos()).toBe(0);
    expect(await q("select 1 from public.kiosk_challenges where identified_at is not null")).toHaveLength(0);
    expect((await takePhoto(session)).body.status).toBe("identified");
  });
  it("si la base falla después de subir la foto, la foto se borra", async () => {
    const session = await verified();
    sb.fail.rpc.add("kiosk_pin_complete");
    const r = await takePhoto(session);
    sb.fail.rpc.clear();
    expect(r.status).toBe(503);
    expect(eventPhotos()).toBe(0);
  });
  it("no acepta reutilizar una foto anterior", async () => {
    const old = await freshPhoto();
    const s1 = await verified();
    expect((await takePhoto(s1, middle(), old)).body.status).toBe("identified");
    const { session } = await openPin();
    await typePin(session, "1111");
    expect((await takePhoto(session, middle(), old)).body.code).toBe("foto_repetida");
  });
  it("31, 34 · cancelar con la foto ya tomada anula el ticket y borra la foto", async () => {
    const session = await verified();
    const done = await takePhoto(session);
    expect(eventPhotos()).toBe(2);
    await call("pin/cancel", { session });
    expect(eventPhotos()).toBe(0);
    expect((await press(done.body.ticket!, "ENTRADA")).status).toBe(409);
    expect(await q("select 1 from public.attendance_events")).toHaveLength(0);
  });
  it("cancelar DESPUÉS de marcar no borra la evidencia", async () => {
    const session = await verified();
    const done = await takePhoto(session);
    await press(done.body.ticket!, "ENTRADA");
    await call("pin/cancel", { session });
    expect(eventPhotos()).toBe(2);
  });
  it("con la evidencia facial apagada en Configuración, la del PIN sigue siendo obligatoria", async () => {
    await q("update public.settings set evidence_enabled = false");
    (await import("@/lib/settings")).invalidateSettingsCache();
    const session = await verified();
    expect((await takePhoto(session)).body.status).toBe("identified");
    expect(eventPhotos()).toBe(2);
    await q("update public.settings set evidence_enabled = true");
  });
});

describe("48 · manipulación desde el navegador", () => {
  it("la foto sin PIN verificado no identifica", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    expect((await takePhoto(session)).body.code).toBe("pin_sesion_vencida");
  });
  it("mandar un empleado elegido a mano se ignora", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    await call("pin/verify", { session, pin: "1111", employeeId: w.ids.carlos, candidate_ids: [w.ids.carlos] });
    expect((await takePhoto(session)).body).toMatchObject({ employee: { firstName: "Ana" } });
  });
  it("marcar con el reto ambiguo, sin PIN, no funciona", async () => {
    await openPin();
    const [{ id }] = await q<{ id: string }>("select id from public.kiosk_challenges");
    expect((await press(id, "ENTRADA")).body.code).toBe("ticket_invalido");
  });
  it("la sesión no se puede usar desde otro equipo", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    expect((await typePin(session, "1111", { ip: "190.0.0.99" })).body.ok).toBe(false);
    expect((await typePin(session, "1111", { ua: "Otro navegador" })).body.ok).toBe(false);
  });
  it("el rostro temporal de una confirmación abandonada se borra al abrir la siguiente", async () => {
    await openPin();
    await q("update public.kiosk_pin_sessions set expires_at = now() - interval '1 second', closed_at = null, descriptor = $1", [`[${w.faces.ana.join(",")}]`]);
    await look(middle());
    expect(await q("select count(*)::int n from public.kiosk_pin_sessions where descriptor is not null and expires_at < now()")).toEqual([{ n: 0 }]);
  });
  it("35 · una sesión vencida no sirve", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    await q("update public.kiosk_pin_sessions set expires_at = now() - interval '1 second'");
    expect((await typePin(session, "1111")).body.code).toBe("pin_sesion_vencida");
  });
  it("si el administrador desactiva el PIN entre el código y la foto, ya no vale", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    await typePin(session, "1111");
    await (await admin()).setPinEnabledAction(w.ids.ana, false);
    expect((await takePhoto(session)).body.code).toBe("pin_no_disponible");
    expect(eventPhotos()).toBe(0);
  });
  it("si dos candidatos tuvieran el mismo PIN (cambio de sucursal), no se adivina", async () => {
    await givePin(w.ids.ana, "1111");
    await givePin(w.ids.diego, "1111"); // otra sucursal: permitido
    const { session } = await openPin();
    await q("update public.kiosk_pin_sessions set candidate_ids = array[$1, $2]::uuid[], candidate_distances = '{0.2, 0.2}'", [w.ids.ana, w.ids.diego]);
    expect((await typePin(session, "1111")).body.code).toBe("pin_incorrecto");
  });
});

describe("39 · Pucará y Rumicucho son independientes", () => {
  it("un rostro de Rumicucho no abre PIN en Pucará y el PIN puede repetirse entre sucursales", async () => {
    await givePin(w.ids.ana, "1111");
    expect(await givePin(w.ids.diego, "1111")).toMatchObject({ ok: true });
    expect((await look(toward(w.faces.diego, w.faces.elsa, 0.2))).body.code).toBe("desconocido");
  });
  it("Rumicucho: la verificación con giros también llega al PIN", async () => {
    await givePin(w.ids.elsa, "4321");
    const ch = await call("challenge", { branchCode: "rumicucho" });
    const v = toward(w.faces.diego, w.faces.elsa, 0.2);
    const yaw = [0, 0, 0, 0, 0, -0.1, -0.25, -0.1, 0, 0.1, 0.25, 0.1, 0, 0];
    const r = await call("identify", {
      branchCode: "rumicucho", challengeId: ch.body.challengeId, descriptors: near(v, 0.03, 2), ...photo,
      frames: yaw.map((y, i) => ({ t: i * 100, ear: 0.3 + (i % 3) * 0.02, yaw: y, size: 0.3 })),
    });
    expect(r.body.code).toBe("ambiguo");
    const session = r.body.pin!.session;
    const refined = await call("pin/refine", { branchCode: "rumicucho", session, descriptors: near(v, 0.03, 3, 70), ...photo });
    expect(refined.body.code).toBe("pin_requerido");
    await call("pin/verify", { branchCode: "rumicucho", session, pin: "4321" });
    const done = await call("pin/photo", { branchCode: "rumicucho", session, descriptors: near(v, 0.03, 2, 90), ...(await freshPhoto()) });
    expect(done.body).toMatchObject({ status: "identified", employee: { firstName: "Elsa" } });
  });
});

describe("panel del administrador", () => {
  it("06 · sin ser administrador (o sin sesión) no se puede hacer nada", async () => {
    const a = await admin();
    const { enrollFaceAction } = await import("@/app/dashboard/empleados/[id]/enrolar/actions");
    for (const user of [NO_ADMIN, null]) {
      await signIn(user);
      const results = [
        await a.setPinEnabledAction(w.ids.ana, true), await a.startPinSetupAction(w.ids.ana), await a.resetPinAction(w.ids.ana), await a.unlockPinAction(w.ids.ana),
        await a.savePinAction({ employeeId: w.ids.ana, pin: "1234", confirm: "1234" }),
        await enrollFaceAction({ employeeId: w.ids.carlos, descriptors: samples(w.faces.ana), scores: [1, 1, 1, 1, 1], differentFrom: [w.ids.ana, w.ids.bea] }),
      ];
      expect(results.every((r) => !r.ok)).toBe(true);
    }
    expect(await q("select 1 from public.employee_pins")).toHaveLength(0);
  });
  it("02, 05 · rostro parecido: avisa con datos reales, y solo se guarda al confirmar que son diferentes", async () => {
    const [{ id }] = await q<{ id: string }>("insert into public.employees (full_name, cedula, branch_id, position, entry_time, consent_at) values ('Gina Nueva', '1700000021', $1, 'Vendedora', '07:00', now()) returning id", [w.puc]);
    const { enrollFaceAction } = await import("@/app/dashboard/empleados/[id]/enrolar/actions");
    const input = { employeeId: id, descriptors: samples(toward(w.faces.carlos, face(9), 0.42)), scores: [0.9, 0.9, 0.9, 0.9, 0.9] };
    const first = await enrollFaceAction(input);
    expect(first).toMatchObject({ ok: false, similar: [{ id: w.ids.carlos, name: "Carlos Simulado", branchName: "Pucará", threshold: 0.5, photoUrl: null }] });
    expect(await q("select 1 from public.face_templates where employee_id = $1", [id])).toHaveLength(0);
    const saved = await enrollFaceAction({ ...input, differentFrom: [w.ids.carlos] });
    expect(saved).toMatchObject({ ok: true, data: { pinPeople: [{ name: "Gina Nueva", pin: "deshabilitado" }, { name: "Carlos Simulado", pin: "deshabilitado" }] } });
    // 09 · y sin activar ningún PIN, su reconocimiento sigue siendo posible con la regla estricta.
    expect((await look(w.faces.carlos)).body.status).toBe("identified");
    await q("delete from public.employees where id = $1", [id]);
  });
  it("01 · registro sin coincidencias: igual que siempre", async () => {
    const [{ id }] = await q<{ id: string }>("insert into public.employees (full_name, cedula, branch_id, position, entry_time, consent_at) values ('Hugo Único', '1700000022', $1, 'Vendedor', '07:00', now()) returning id", [w.puc]);
    const { enrollFaceAction } = await import("@/app/dashboard/empleados/[id]/enrolar/actions");
    const r = await enrollFaceAction({ employeeId: id, descriptors: samples(face(33)), scores: [1, 1, 1, 1, 1] });
    expect(r).toMatchObject({ ok: true, message: "Rostro enrolado con 5 muestras." });
    expect(r.ok && r.data?.pinPeople).toBeFalsy();
    await q("delete from public.employees where id = $1", [id]);
  });
  it("11 · confirmación distinta, formato inválido y PIN con letras se rechazan", async () => {
    const a = await admin();
    await a.setPinEnabledAction(w.ids.ana, true);
    expect(await a.savePinAction({ employeeId: w.ids.ana, pin: "1234", confirm: "1243" })).toMatchObject({ ok: false, error: expect.stringMatching(/no coinciden/) });
    for (const pin of ["123", "12345", "12a4", "１２３４", " 123"]) expect((await a.savePinAction({ employeeId: w.ids.ana, pin, confirm: pin })).ok).toBe(false);
  });
  it("13 · no se repite un PIN en la sucursal, ni siquiera uno desactivado", async () => {
    await givePin(w.ids.ana, "1111");
    await (await admin()).setPinEnabledAction(w.ids.ana, false);
    expect(await givePin(w.ids.bea, "1111")).toMatchObject({ ok: false, error: expect.stringMatching(/Elige otro/) });
  });
  it("20, 21 · desactivar corta el PIN al instante; reactivar devuelve el mismo", async () => {
    await givePin(w.ids.ana, "1111");
    const a = await admin();
    await a.setPinEnabledAction(w.ids.ana, false);
    expect((await openPin()).refined.body.code).toBe("ambiguo");
    expect(await a.setPinEnabledAction(w.ids.ana, true)).toMatchObject({ ok: true, data: { hasPin: true } });
    expect((await typePin((await openPin()).session, "1111")).body.ok).toBe(true);
  });
  it("22, 24 · cambio directo por el administrador: el PIN anterior deja de servir", async () => {
    await givePin(w.ids.ana, "1111");
    expect(await (await admin()).savePinAction({ employeeId: w.ids.ana, pin: "5555", confirm: "5555" })).toMatchObject({ ok: true });
    const { session } = await openPin();
    expect((await typePin(session, "1111")).body.code).toBe("pin_incorrecto");
    expect((await typePin(session, "5555")).body.ok).toBe(true);
  });
  it("23, 49 · restablecer para que cree uno nuevo; si se interrumpe queda pendiente y se retoma", async () => {
    await givePin(w.ids.ana, "1111");
    const a = await admin();
    await a.resetPinAction(w.ids.ana);
    expect((await openPin()).refined.body.code).toBe("ambiguo"); // el anterior ya no existe
    const abandoned = await a.startPinSetupAction(w.ids.ana);
    const again = await a.startPinSetupAction(w.ids.ana); // se cerró la pantalla y se volvió a abrir
    if (!abandoned.ok || !again.ok) throw new Error("no autorizó");
    expect((await a.savePinAction({ employeeId: w.ids.ana, pin: "6666", confirm: "6666", token: abandoned.data!.token })).ok).toBe(false);
    expect((await a.savePinAction({ employeeId: w.ids.ana, pin: "6666", confirm: "6666", token: again.data!.token })).ok).toBe(true);
    expect((await typePin((await openPin()).session, "6666")).body.ok).toBe(true);
  });
  it("el resumen del panel nunca incluye el hash y muestra los cuatro estados", async () => {
    await givePin(w.ids.ana, "1111");
    await givePin(w.ids.carlos, "3333");
    await (await admin()).setPinEnabledAction(w.ids.bea, true);
    await q("update public.employee_pins set locked_until = now() + interval '3 minutes' where employee_id = $1", [w.ids.carlos]);
    const list = (await (await import("@/lib/pin/overview")).loadIdentityOverview())!;
    expect(Object.fromEntries(list.map((x) => [x.name.split(" ")[0], x.pin]))).toEqual({ Ana: "configurado", Beatriz: "pendiente", Carlos: "bloqueado", Diego: "deshabilitado", Elsa: "deshabilitado" });
    expect(JSON.stringify(list)).not.toContain("scrypt");
  });
  it("36, 37 · la foto se ve en el panel; sin permiso ni firma no hay forma de abrirla", async () => {
    await givePin(w.ids.ana, "1111");
    const { session } = await openPin();
    await typePin(session, "1111");
    await press((await takePhoto(session)).body.ticket!, "ENTRADA");
    const { getDayEvidenceAction } = await import("@/app/dashboard/evidence-actions");
    const { todayInTz } = await import("@/lib/time");
    const r = await getDayEvidenceAction(w.ids.ana, todayInTz());
    const item = r.ok ? r.data!.items[0] : null;
    expect(item).toMatchObject({ method: "PIN de respaldo con fotografía", methodReason: "Coincidencia facial ambigua" });
    expect((await fetch(item!.sceneUrl!)).headers.get("content-type")).toBe("image/jpeg");
    const path = new URL(item!.sceneUrl!).pathname.replace("/object/sign/", "/object/public/");
    expect((await fetch(sb.url + path)).ok).toBe(false);
    expect((await fetch(item!.sceneUrl!.replace(/token=.*/, "token=falso"))).ok).toBe(false);
    expect((await fetch(`${sb.url}${path.replace("/public/", "/")}`, { headers: { apikey: LOCAL_KEYS.publishable, Authorization: `Bearer ${login.token}` } })).ok).toBe(false);
    await signIn(NO_ADMIN);
    expect((await getDayEvidenceAction(w.ids.ana, todayInTz())).ok).toBe(false);
  });
});

describe("sin configurar o sin migrar", () => {
  it("una PIN_PEPPER ausente, vacía o muy corta apaga solo el PIN: nunca tumba la aplicación", async () => {
    const saved = process.env.PIN_PEPPER;
    try {
      for (const bad of [undefined, "", "corta", "   "]) {
        vi.resetModules();
        if (bad === undefined) delete process.env.PIN_PEPPER;
        else process.env.PIN_PEPPER = bad;
        const env = await import("@/lib/env");
        expect(env.serverEnv().PIN_PEPPER).toBeUndefined();
        expect(env.isDevMode()).toBe(true);
      }
    } finally {
      process.env.PIN_PEPPER = saved;
      vi.resetModules();
    }
  });
  it("sin PIN_PEPPER el PIN queda apagado y el reconocimiento sigue igual", async () => {
    await givePin(w.ids.ana, "1111");
    const env = (await import("@/lib/env")).serverEnv();
    const pepper = env.PIN_PEPPER;
    env.PIN_PEPPER = undefined;
    try {
      expect(await (await admin()).setPinEnabledAction(w.ids.bea, true)).toMatchObject({ ok: false, error: expect.stringMatching(/PIN_PEPPER/) });
      expect((await openPin()).refined.body.code).toBe("ambiguo");
      expect((await look(w.faces.carlos)).body.status).toBe("identified");
    } finally {
      env.PIN_PEPPER = pepper;
    }
  });
});
