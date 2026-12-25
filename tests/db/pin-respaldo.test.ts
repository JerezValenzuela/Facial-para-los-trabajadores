/** PIN de respaldo en la base de datos (PGlite, datos ficticios): funciones, permisos y compatibilidad. */
import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { applyMigration, asRole, freshDb } from "./pglite";
import { ADMIN, face, NO_ADMIN, noise, samples, type Seeded, seedWorkers, toward, vec } from "./pin-datos";

const CAL = "20261214000020_calendario_laboral.sql";
const HASH = (x: string) => `scrypt$v1$prueba$${x}`;

let db: PGlite;
let w: Seeded;
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows;
const code = async (p: Promise<unknown>) => p.then(() => "sin error", (e: { message: string }) => e.message);

async function users(d: PGlite) {
  await d.exec(`insert into auth.users (id, email) values ('${ADMIN}', 'a@x.test'), ('${NO_ADMIN}', 'b@x.test');
    insert into public.admin_users (user_id, email) values ('${ADMIN}', 'a@x.test');`);
}

beforeAll(async () => {
  // El MISMO orden que producción: la 0022 sin el calendario laboral (0020).
  db = await freshDb({ skip: [CAL] });
  await users(db);
  w = await seedWorkers(db);
}, 120_000);

describe("estado inicial y compatibilidad", () => {
  it("todos empiezan con el PIN deshabilitado y sin tocar sus datos", async () => {
    const rows = await q<{ pin_enabled: boolean; pin_configured: boolean; templates: number }>("select * from public.admin_pin_overview()");
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => !r.pin_enabled && !r.pin_configured && r.templates === 5)).toBe(true);
  });

  it("mide exactamente la misma distancia que la función anterior, por sucursal", async () => {
    for (const who of Object.keys(w.faces)) {
      const probe = vec(noise(w.faces[who], 0.2, 7));
      for (const branch of [w.puc, w.rum]) {
        const old = await q<{ employee_id: string; distance: number }>("select employee_id, distance from public.kiosk_match_face($1, 10, $2)", [probe, branch]);
        const now = await q<{ employee_id: string; distance: number }>("select employee_id, distance from public.kiosk_identify_face($1, '[]', 10, $2)", [probe, branch]);
        expect(now).toEqual(old);
      }
    }
  });

  it("detecta sola quiénes se parecen y no cruza sucursales", async () => {
    const [ana] = await q<{ similar_to: string[] }>("select * from public.kiosk_identify_face($1, '[]', 3, $2)", [vec(w.faces.ana), w.puc]);
    expect(ana.similar_to).toEqual([w.ids.bea]);
    const [carlos] = await q<{ similar_to: string[]; employee_id: string }>("select * from public.kiosk_identify_face($1, '[]', 3, $2)", [vec(w.faces.carlos), w.puc]);
    expect(carlos).toMatchObject({ employee_id: w.ids.carlos, similar_to: [] });
  });

  it("una marcación de la versión ANTERIOR de la app sigue entrando y queda como facial", async () => {
    const [ch] = await q<{ id: string }>(
      "insert into public.kiosk_challenges (steps, ip, branch_id, expires_at, consumed_at, employee_id, identified_at, match_distance) values ('{}', '10.0.0.1', $1, now() + interval '1 minute', now(), $2, now(), 0.3) returning id",
      [w.puc, w.ids.carlos],
    );
    await q("select * from public.kiosk_register_attendance($1, 'ENTRADA', '10.0.0.1')", [ch.id]);
    expect(await q("select identification_method m, identification_reason r from public.attendance_events where employee_id = $1", [w.ids.carlos])).toEqual([{ m: "facial", r: null }]);
  });

  it("los registros históricos sin dato quedan en NULL, no se inventan", async () => {
    await q("insert into public.attendance_events (employee_id, branch_id, event_type, occurred_at, work_date) values ($1, $2, 'ENTRADA', now() - interval '30 days', current_date)", [w.ids.carlos, w.puc]);
    const [r] = await q("select identification_method m from public.attendance_events where challenge_id is null and employee_id = $1", [w.ids.carlos]);
    expect(r).toEqual({ m: null });
  });

  it("aplicar después el calendario laboral (0020) no rompe el PIN ni al revés", async () => {
    const d = await freshDb({ skip: [CAL] });
    await seedWorkers(d);
    await applyMigration(d, CAL);
    const t = await d.query("select tgname from pg_trigger where tgname = 'attendance_events_identification'");
    expect(t.rows).toHaveLength(1);
    const f = await d.query("select 1 from pg_proc where proname in ('kiosk_identify_face', 'kiosk_day_rules')");
    expect(f.rows).toHaveLength(2);
    await d.close();
  }, 60_000);
});

describe("registro de rostros parecidos", () => {
  const nueva = () => samples(toward(w.faces.ana, face(9), 0.42));
  let gina: string;
  beforeAll(async () => {
    [{ id: gina }] = await q<{ id: string }>("insert into public.employees (full_name, cedula, branch_id, position, entry_time, consent_at) values ('Gina Nueva', '1700000020', $1, 'Vendedora', '07:00', now()) returning id", [w.puc]);
  });
  const enroll = (user: string, different: string[]) =>
    asRole(db, "authenticated", user, () => db.query("select public.admin_enroll_face_authorized($1, $2, $3, $4)", [gina, JSON.stringify(nueva()), [0.9, 0.9, 0.9, 0.9, 0.9], different]));

  it("la función de siempre sigue bloqueando el parecido y no guarda nada", async () => {
    const r = await code(asRole(db, "authenticated", ADMIN, () => db.query("select public.admin_enroll_face($1, $2)", [gina, JSON.stringify(nueva())])));
    expect(r).toBe("CARA_DUPLICADA");
    expect(await q("select 1 from public.face_templates where employee_id = $1", [gina])).toHaveLength(0);
  });
  it("informa a quién se parece, con la distancia real", async () => {
    const r = await asRole(db, "authenticated", ADMIN, () => q<{ employee_id: string; distance: number; threshold: number }>("select * from public.admin_face_similar_candidates($1, $2)", [gina, JSON.stringify(nueva())]));
    const ana = r.find((x) => x.employee_id === w.ids.ana)!;
    expect(ana.distance).toBeGreaterThan(0.38);
    expect(ana.threshold).toBe(0.5);
    expect(r.every((x) => x.distance < 0.5)).toBe(true);
    expect(r.map((x) => x.employee_id)).not.toContain(w.ids.carlos);
  });
  it("un usuario que no es administrador no puede autorizar", async () => {
    expect(await code(enroll(NO_ADMIN, [w.ids.ana]))).toBe("NO_AUTORIZADO");
    expect(await code(asRole(db, "anon", null, () => db.query("select public.admin_enroll_face_authorized($1, '[]', '{}', '{}')", [gina])))).toMatch(/permission denied/);
  });
  it("autorizar a una persona no autoriza a otras parecidas que no se mostraron", async () => {
    expect(await code(enroll(ADMIN, [w.ids.carlos]))).toBe("CARA_DUPLICADA");
    expect(await q("select 1 from public.face_similarity_authorizations")).toHaveLength(0);
  });
  it("con la confirmación del administrador se guarda, con auditoría y sin tocar el rostro existente", async () => {
    const similar = await asRole(db, "authenticated", ADMIN, () => q<{ employee_id: string }>("select employee_id from public.admin_face_similar_candidates($1, $2)", [gina, JSON.stringify(nueva())]));
    await enroll(ADMIN, similar.map((s) => s.employee_id));
    expect(await q("select 1 from public.face_templates where employee_id = $1", [gina])).toHaveLength(5);
    expect(await q("select 1 from public.face_templates where employee_id = $1", [w.ids.ana])).toHaveLength(5);
    const [a] = await q<{ actor_id: string; details: { personas_diferentes_de: { empleado: string }[] } }>("select actor_id, details from public.audit_log where action = 'autorizar_rostro_similar'");
    expect(a.actor_id).toBe(ADMIN);
    expect(a.details.personas_diferentes_de.map((x) => x.empleado)).toContain(w.ids.ana);
  });
  it("la cédula duplicada se sigue rechazando siempre", async () => {
    expect(await code(q("insert into public.employees (full_name, cedula, branch_id, position, entry_time) values ('Otra Persona', '1700000020', $1, 'Vendedora', '07:00')", [w.puc]))).toMatch(/duplicate key/);
  });
});

describe("administración del PIN", () => {
  const set = (id: string, on: boolean, actor = ADMIN) => q<{ r: boolean }>("select public.admin_pin_set_enabled($1, $2, $3) r", [id, on, actor]);
  const store = (id: string, hash: string, checked: string[], setup: string | null = null, actor = ADMIN) =>
    q("select public.admin_pin_store($1, $2, $3, $4, $5)", [id, actor, hash, checked, setup]);
  const row = async (id: string) => (await q<{ enabled: boolean; pin_hash: string | null; setup_hash: string | null }>("select * from public.employee_pins where employee_id = $1", [id]))[0];

  it("la base exige un administrador activo aunque el servidor se equivoque", async () => {
    for (const actor of [NO_ADMIN, null]) {
      expect(await code(q("select public.admin_pin_set_enabled($1, true, $2)", [w.ids.ana, actor]))).toBe("NO_AUTORIZADO");
      expect(await code(q("select public.admin_pin_reset($1, $2)", [w.ids.ana, actor]))).toBe("NO_AUTORIZADO");
      expect(await code(q("select public.admin_pin_unlock($1, $2)", [w.ids.ana, actor]))).toBe("NO_AUTORIZADO");
    }
  });
  it("nunca acepta un PIN sin convertir en hash", async () => {
    await set(w.ids.ana, true);
    expect(await code(store(w.ids.ana, "1234", []))).toBe("DATOS_INVALIDOS");
    expect(await code(q("update public.employee_pins set pin_hash = '1234' where employee_id = $1", [w.ids.ana]))).toMatch(/check constraint/);
  });
  it("creación por el trabajador: la autorización sirve una sola vez y vence", async () => {
    expect(await code(store(w.ids.ana, HASH("ana"), [], "sin-autorizar"))).toBe("PIN_AUTORIZACION_INVALIDA");
    await q("select public.admin_pin_start_setup($1, $2, 'permiso1')", [w.ids.ana, ADMIN]);
    await q("update public.employee_pins set setup_expires_at = now() - interval '1 second' where employee_id = $1", [w.ids.ana]);
    expect(await code(store(w.ids.ana, HASH("ana"), [], "permiso1"))).toBe("PIN_AUTORIZACION_INVALIDA");
    await q("select public.admin_pin_start_setup($1, $2, 'permiso2')", [w.ids.ana, ADMIN]);
    await store(w.ids.ana, HASH("ana"), [], "permiso2");
    expect(await row(w.ids.ana)).toMatchObject({ enabled: true, pin_hash: HASH("ana"), setup_hash: null });
    expect(await code(store(w.ids.ana, HASH("otro"), [], "permiso2"))).toBe("PIN_AUTORIZACION_INVALIDA");
  });
  it("nunca sobrescribe un PIN existente al iniciar una creación", async () => {
    expect(await code(q("select public.admin_pin_start_setup($1, $2, 'permiso3')", [w.ids.ana, ADMIN]))).toBe("PIN_YA_CONFIGURADO");
  });
  it("si otro PIN de la sucursal cambió mientras se comprobaba, obliga a comprobar otra vez", async () => {
    await set(w.ids.bea, true);
    expect(await code(store(w.ids.bea, HASH("bea"), []))).toBe("PIN_CONCURRENTE");
    await store(w.ids.bea, HASH("bea"), [HASH("ana")]);
    // Rumicucho no ve los PIN de Pucará.
    expect(await q("select * from public.admin_pin_branch_hashes($1)", [w.ids.diego])).toHaveLength(0);
  });
  it("desactivar conserva el hash; reactivar devuelve el mismo PIN y cuenta para los repetidos", async () => {
    await set(w.ids.ana, false);
    expect(await row(w.ids.ana)).toMatchObject({ enabled: false, pin_hash: HASH("ana") });
    expect(await q<{ pin_hash: string }>("select pin_hash from public.admin_pin_branch_hashes($1)", [w.ids.bea])).toEqual([{ pin_hash: HASH("ana") }]);
    expect((await set(w.ids.ana, true))[0].r).toBe(true);
    expect((await row(w.ids.ana)).pin_hash).toBe(HASH("ana"));
  });
  it("restablecer invalida el PIN de inmediato y lo deja pendiente, sin tocar marcaciones", async () => {
    const before = await q("select count(*)::int n from public.attendance_events");
    await q("select public.admin_pin_reset($1, $2)", [w.ids.ana, ADMIN]);
    expect(await row(w.ids.ana)).toMatchObject({ enabled: true, pin_hash: null });
    expect(await q("select count(*)::int n from public.attendance_events")).toEqual(before);
  });
  it("la auditoría dice quién, cuándo y qué, sin PIN ni hash", async () => {
    const rows = await q<{ action: string; actor_id: string; details: unknown }>("select action, actor_id, details from public.audit_log where action like '%pin%'");
    expect(new Set(rows.map((r) => r.action))).toEqual(new Set(["activar_pin", "desactivar_pin", "autorizar_creacion_pin", "crear_pin", "cambiar_pin", "restablecer_pin"]));
    expect(rows.every((r) => r.actor_id === ADMIN)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/scrypt|"hash"|\b\d{4}\b"/);
  });
});

describe("permisos: ni el administrador desde el navegador ve hashes o sesiones", () => {
  it.each(["employee_pins", "kiosk_pin_sessions"])("%s solo la lee el servidor", async (table) => {
    for (const [role, user] of [["anon", null], ["authenticated", NO_ADMIN], ["authenticated", ADMIN]] as const) {
      expect(await code(asRole(db, role, user, () => db.query(`select * from public.${table}`)))).toMatch(/permission denied/);
    }
  });
  it("las parejas autorizadas solo las ve un administrador", async () => {
    const count = (user: string) => asRole(db, "authenticated", user, async () => (await db.query("select * from public.face_similarity_authorizations")).rows.length);
    expect(await count(ADMIN)).toBeGreaterThan(0);
    expect(await count(NO_ADMIN)).toBe(0);
  });
  it("ninguna función del PIN se puede llamar desde el navegador", async () => {
    const rows = await q<{ f: string }>(
      `select p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and (p.proname like '%pin%' or p.proname in ('kiosk_identify_face', 'set_identification_method'))
          and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`,
    );
    expect(rows).toEqual([]);
  });
  it("toda tabla pública tiene RLS activado", async () => {
    expect(await q("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity")).toEqual([]);
  });
});

describe("limpieza automática existente", () => {
  it("con la misma función y el mismo plazo, vacía la foto del PIN pero conserva la marcación y su método", async () => {
    const [ch] = await q<{ id: string }>(
      "insert into public.kiosk_challenges (steps, ip, branch_id, created_at, expires_at, consumed_at) values ('{}', '10.0.0.9', $1, now() - interval '100 days', now(), now()) returning id", [w.rum]);
    await q("insert into public.kiosk_pin_sessions (challenge_id, ip, candidate_ids, candidate_distances, verified_employee_id, verified_at, completed_at, expires_at) values ($1, '10.0.0.9', array[$2::uuid], '{0.4}', $2, now(), now(), now())", [ch.id, w.ids.diego]);
    await q("update public.kiosk_challenges set identification_method = 'pin_foto', identification_reason = 'coincidencia_ambigua' where id = $1", [ch.id]);
    await q("insert into public.attendance_events (employee_id, branch_id, event_type, occurred_at, work_date, challenge_id, evidence_path, scene_path) values ($1, $2, 'ENTRADA', now() - interval '100 days', current_date, $3, 'eventos/viejo/a.jpg', 'eventos/viejo/b.jpg')", [w.ids.diego, w.rum, ch.id]);
    await q("select public.cleanup_kiosk_data(now() - interval '90 days')");
    const [e] = await q("select identification_method m, evidence_path a, scene_path b from public.attendance_events where employee_id = $1", [w.ids.diego]);
    expect(e).toEqual({ m: "pin_foto", a: null, b: null });
    // La sesión temporal se fue con su reto (limpieza de 2 días que ya existía).
    expect(await q("select 1 from public.kiosk_pin_sessions where challenge_id = $1", [ch.id])).toHaveLength(0);
  });
});

describe("reversión (supabase/manual/revertir_pin_respaldo.sql)", () => {
  it("vuelve al reconocimiento anterior sin borrar marcaciones, rostros ni PIN; y la app sigue marcando", async () => {
    const counts = "select (select count(*)::int from public.attendance_events) e, (select count(*)::int from public.face_templates) f, (select count(*)::int from public.employees) w, (select count(*)::int from public.permissions) p";
    const [before] = await q(counts);
    const pins = (await q<{ n: number }>("select count(*)::int n from public.employee_pins"))[0].n;
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "manual", "revertir_pin_respaldo.sql"), "utf8"));
    expect((await q(counts))[0]).toEqual(before);
    expect((await q<{ n: number }>("select count(*)::int n from public.employee_pins_respaldo"))[0].n).toBe(pins);
    expect(await q("select employee_id from public.kiosk_match_face($1, 1, $2)", [vec(w.faces.elsa), w.rum])).toEqual([{ employee_id: w.ids.elsa }]);
    const [ch] = await q<{ id: string }>(
      "insert into public.kiosk_challenges (steps, ip, branch_id, expires_at, consumed_at, employee_id, identified_at) values ('{}', '10.0.0.1', $1, now(), now(), $2, now()) returning id", [w.rum, w.ids.elsa]);
    await q("select * from public.kiosk_register_attendance($1, 'ENTRADA', '10.0.0.1')", [ch.id]);
    expect(await q("select 1 from public.attendance_events where employee_id = $1", [w.ids.elsa])).toHaveLength(1);
  });
});
