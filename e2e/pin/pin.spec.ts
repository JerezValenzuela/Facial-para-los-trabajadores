import { expect, test, type Page } from "@playwright/test";
import { ADMIN, face, noise, samples, toward, vec } from "../../tests/db/pin-datos";
import { type LocalSupabase, startLocalSupabase } from "../../tests/db/supabase-local";
import { descriptorOf, installCamera, type Scene, scenes, show, unplug } from "./camara";

/** Kiosco y panel REALES en Chrome, con detector facial real y cámara simulada. Datos ficticios. */
test.describe.configure({ mode: "serial" });

let sb: LocalSupabase;
let img: Record<Scene, string>;
const ids: Record<string, string> = {};
const OUT = "entregables-pin";
const LOGIN = { email: "admin@prueba.test", password: "clave-ficticia-1" };
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await sb.db.query<T>(sql, p)).rows;
let A: number[] = [];

async function worker(key: string, name: string, cedula: string, center: number[] | null, branch = "pucara") {
  const [r] = await q<{ id: string }>(
    "insert into public.employees (full_name, cedula, branch_id, position, entry_time, work_days, no_lunch_days, consent_at, consent_version) select $1, $2, id, 'Vendedora', '07:00', '{1,2,3,4,5,6,7}', '{}', now(), 'v1' from public.branches where code = $3 returning id",
    [name, cedula, branch],
  );
  ids[key] = r.id;
  if (center) for (const s of samples(center)) await q("insert into public.face_templates (employee_id, descriptor) values ($1, $2)", [r.id, vec(s)]);
}
async function clean() {
  for (const t of ["attendance_events", "kiosk_challenges", "failed_attempts", "rate_limits"]) await q(`delete from public.${t}`);
}
async function kiosk(page: Page, first: Scene) {
  await installCamera(page, img, first);
  await page.goto("/marcar?sucursal=pucara");
}
const pinScreen = (page: Page) => page.getByRole("heading", { name: "Confirma tu identidad" });
/** Captura con las animaciones de entrada ya terminadas. */
const shoot = async (page: Page, name: string, fullPage = false) => {
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage });
};
const type = async (page: Page, pin: string) => {
  for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
};
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Correo electrónico").fill(LOGIN.email);
  await page.getByLabel("Contraseña").fill(LOGIN.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await page.waitForURL("**/dashboard");
}

test.beforeAll(async ({ browser }) => {
  sb = await startLocalSupabase({ port: 54399, skip: ["20261214000020_calendario_laboral.sql"] });
  await sb.addUser({ id: ADMIN, ...LOGIN });
  await q("insert into public.admin_users (user_id, email, full_name) values ($1, $2, 'Admin Prueba')", [ADMIN, LOGIN.email]);
  await q("insert into public.branches (code, name) values ('pucara', 'Pucará'), ('rumicucho', 'Rumicucho') on conflict do nothing");
  await q("insert into public.settings (id) values (1) on conflict do nothing");
  await q("update public.settings set cooldown_seconds = 10 where id = 1");
  img = await scenes();
  const page = await browser.newPage();
  await page.goto("/");
  const found: Record<string, number> = {};
  for (const k of ["personaA", "personaB", "dos", "nadie", "negra"] as const) {
    const r = await descriptorOf(page, img[k]);
    found[k] = r.faces;
    if (k.startsWith("persona")) expect(Math.abs(r.yaw), `${k} mira de frente`).toBeLessThan(0.12);
  }
  expect(found).toEqual({ personaA: 1, personaB: 1, dos: 2, nadie: 0, negra: 0 });
  A = (await descriptorOf(page, img.personaA)).descriptor;
  const B = (await descriptorOf(page, img.personaB)).descriptor;
  await page.close();
  await worker("lucia", "Lucía Existente", "1700000031", noise(A, 0.2, 1));
  // Última foto del kiosco de Lucía (para compararla en la advertencia).
  const old = "eventos/2026-12-01/lucia.jpg";
  sb.files.set(old, Buffer.from(img.personaB.split(",")[1], "base64"));
  await q("insert into public.attendance_events (employee_id, branch_id, event_type, occurred_at, work_date, evidence_path) select id, branch_id, 'ENTRADA', '2026-12-01T12:00:00Z', '2026-12-01', $2 from public.employees where id = $1", [ids.lucia, old]);
  await worker("nora", "Nora Nueva", "1700000032", null);
  await worker("berta", "Berta Distinta", "1700000033", B);
  await worker("raul", "Raúl de Rumicucho", "1700000034", face(40), "rumicucho");
});
test.afterAll(() => sb.stop());

test("registro con rostro parecido: advertencia, cancelar, recapturar, autorizar y activar el PIN de ambas", async ({ page }) => {
  await installCamera(page, img, "personaA");
  await login(page);
  const enroll = async () => {
    for (let i = 1; i <= 3; i++) {
      // Si coincide con la captura automática, el botón ignora ese toque: se vuelve a pulsar, como haría una persona.
      await expect(async () => {
        await page.getByRole("button", { name: "Capturar ahora" }).click();
        await expect(page.getByRole("button", { name: new RegExp(`Guardar \\([${i}-5]/5\\)`) })).toBeVisible({ timeout: 2_500 });
      }).toPass({ timeout: 25_000 });
    }
    await page.getByRole("button", { name: /^Guardar \(/ }).click();
  };
  const warning = page.getByRole("dialog", { name: "Posible coincidencia facial" });

  // Cancelar registro: vuelve a la ficha y no guarda nada.
  await page.goto(`/dashboard/empleados/${ids.nora}/enrolar`);
  await enroll();
  await expect(warning).toContainText("Verifica que se trate de personas diferentes antes de continuar");
  await expect(warning).toContainText("Lucía Existente");
  await expect(warning).toContainText("Sucursal Pucará");
  await expect(warning.getByRole("button", { name: /Son personas diferentes/ })).toBeDisabled();
  await shoot(page, "01-posible-coincidencia");
  await warning.getByRole("button", { name: "Cancelar registro" }).click();
  await page.waitForURL(`**/empleados/${ids.nora}`);
  expect(await q("select 1 from public.face_templates where employee_id = $1", [ids.nora])).toHaveLength(0);

  // Volver a capturar: empieza de cero.
  await page.goto(`/dashboard/empleados/${ids.nora}/enrolar`);
  await enroll();
  await warning.getByRole("button", { name: "Volver a capturar el rostro" }).click();
  await expect(warning).toBeHidden();
  await enroll();

  // Confirmar que son diferentes.
  await warning.getByRole("checkbox").check();
  await warning.getByRole("button", { name: /Son personas diferentes/ }).click();
  const offer = page.getByRole("dialog", { name: "Configuración de identificación adicional" });
  await expect(offer).toBeVisible();
  expect((await q("select 1 from public.face_templates where employee_id = $1", [ids.nora])).length).toBeGreaterThanOrEqual(3);
  expect(await q("select 1 from public.audit_log where action = 'autorizar_rostro_similar' and actor_id = $1", [ADMIN])).toHaveLength(1);

  // Continuar sin PIN exige una advertencia previa; aquí se activan los dos.
  await offer.getByRole("button", { name: "Continuar sin activar ningún PIN" }).click();
  await expect(offer.getByRole("button", { name: "Entiendo, continuar sin PIN" })).toBeVisible();
  for (const name of ["Nora Nueva", "Lucía Existente"]) {
    await offer.getByRole("switch", { name: `Activar PIN de respaldo de ${name}` }).click();
    await expect(offer.getByRole("switch", { name: `Activar PIN de respaldo de ${name}` })).toBeChecked();
  }
  await shoot(page, "02-ofrecer-pin");

  // Nora crea su PIN: primero se equivoca al confirmar.
  await offer.getByRole("button", { name: "Crear PIN ahora" }).first().click();
  const create = page.getByRole("dialog", { name: "Crear PIN de Nora Nueva" });
  await expect(create.getByRole("heading", { name: "Crea tu PIN personal" })).toBeVisible();
  await expect(create.getByRole("button", { name: "5", exact: true })).toBeEnabled();
  await type(page, "04");
  await shoot(page, "03-crear-pin");
  await type(page, "82");
  await expect(create.getByRole("heading", { name: "Confirma tu PIN" })).toBeVisible();
  await type(page, "0483");
  await expect(create.getByRole("alert")).toContainText("no coinciden");
  await type(page, "0482");
  await expect(create.getByRole("heading", { name: "Confirma tu PIN" })).toBeVisible();
  await type(page, "0482");
  await expect(create.getByRole("heading", { name: "¡Listo, Nora!" })).toBeVisible();
  await create.getByRole("button", { name: "Terminar" }).click();
  await offer.getByRole("button", { name: "Terminar" }).click();

  // Nada del PIN queda en el navegador.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + location.href + document.body.innerText);
  expect(stored).not.toContain("0482");
});

test("panel Configuración de asistencia: estados, filtros, repetidos, restablecer, desactivar y reactivar", async ({ page }) => {
  await login(page);
  await page.goto("/dashboard/configuracion-asistencia");
  const card = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
  await expect(card("Nora Nueva")).toContainText("PIN habilitado y configurado");
  await expect(card("Lucía Existente")).toContainText("PIN habilitado, pendiente de creación");
  await expect(card("Berta Distinta")).toContainText("Reconocimiento facial habitual");
  await expect(card("Nora Nueva")).toContainText("Rostro parecido al de Lucía Existente");
  await q("insert into public.employee_pins (employee_id, enabled, pin_hash, locked_until) values ($1, true, 'scrypt$prueba', now() + interval '4 minutes') on conflict (employee_id) do update set enabled = true", [ids.berta]);
  await page.reload();
  await expect(card("Berta Distinta")).toContainText("PIN temporalmente bloqueado");
  await shoot(page, "04-configuracion-asistencia", true);

  // Filtros
  await page.getByLabel("Buscar trabajador").fill("lucia");
  await expect(page.getByRole("list", { name: "Trabajadores" }).getByRole("listitem")).toHaveCount(1);
  await page.getByLabel("Buscar trabajador").fill("");
  await page.getByLabel("Sucursal").selectOption({ label: "Rumicucho" });
  await expect(page.getByRole("list", { name: "Trabajadores" }).getByRole("listitem")).toHaveCount(1);
  await page.getByLabel("Sucursal").selectOption("");
  await page.getByLabel("Estado del PIN").selectOption("pendiente");
  await expect(page.getByRole("list", { name: "Trabajadores" }).getByRole("listitem")).toHaveCount(1);

  // Lucía intenta el mismo PIN de Nora: rechazado. Luego crea el suyo.
  await card("Lucía Existente").getByRole("button", { name: "Crear PIN" }).click();
  const create = page.getByRole("dialog", { name: "Crear PIN de Lucía Existente" });
  await expect(create.getByRole("button", { name: "5", exact: true })).toBeEnabled();
  const twice = async (pin: string) => {
    await type(page, pin);
    await expect(create.getByRole("heading", { name: "Confirma tu PIN" })).toBeVisible();
    await type(page, pin);
  };
  await twice("0482");
  await expect(create.getByRole("alert")).toContainText("Elige otro");
  // También con el teclado físico.
  await page.keyboard.type("1357");
  await expect(create.getByRole("heading", { name: "Confirma tu PIN" })).toBeVisible();
  await page.keyboard.type("1357");
  await expect(create.getByRole("heading", { name: "¡Listo, Lucía!" })).toBeVisible();
  await create.getByRole("button", { name: "Terminar" }).click();

  // Desactivar y reactivar conserva el PIN; restablecer muestra las dos opciones.
  await page.getByLabel("Estado del PIN").selectOption("");
  const sw = page.getByRole("switch", { name: "PIN de respaldo de Lucía Existente" });
  await sw.click();
  await expect(sw).not.toBeChecked();
  await sw.click();
  await expect(sw).toBeChecked();
  await expect(page.getByText("Sigue siendo el que ya tenía")).toBeVisible();
  await card("Nora Nueva").getByRole("button", { name: "Restablecer PIN" }).click();
  await expect(page.getByRole("dialog", { name: "Restablecer PIN de Nora Nueva" })).toBeVisible();
  await shoot(page, "05-restablecer-pin");
  await page.getByRole("button", { name: "Establecer yo un PIN nuevo" }).click();
  await page.getByLabel("Nuevo PIN (4 números)").fill("0909");
  await page.getByLabel("Confirmar PIN").fill("0909");
  await page.getByRole("button", { name: "Guardar PIN" }).click();
  await expect(page.getByText("El anterior ya no funciona")).toBeVisible();
  await q("delete from public.employee_pins where employee_id = $1", [ids.berta]);
});

test("kiosco: rostro claro marca sin PIN", async ({ page }) => {
  await clean();
  await kiosk(page, "personaB");
  await expect(page.getByRole("heading", { name: "Hola, Berta." })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /^Entrar/ }).click();
  await expect(page.getByText("Registro exitoso")).toBeVisible();
  expect(await q("select identification_method m from public.attendance_events")).toEqual([{ m: "facial" }]);
  sb.files.clear();
});

test("kiosco: coincidencia ambigua → PIN → foto automática → marcación con evidencia", async ({ page }) => {
  await clean();
  // Rostro a la misma distancia de las dos: imposible distinguirlas solo con la cámara.
  for (const [who, seed] of [["lucia", 21], ["nora", 22]] as const) {
    await q("delete from public.face_templates where employee_id = $1", [ids[who]]);
    for (const s of samples(toward(A, noise(A, 1, seed), 0.3))) await q("insert into public.face_templates (employee_id, descriptor) values ($1, $2)", [ids[who], vec(s)]);
  }
  await kiosk(page, "personaA");
  await expect(pinScreen(page)).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("main")).not.toContainText(/Nora|Lucía/); // no revela nombres
  await type(page, "77");
  await shoot(page, "06-kiosco-pin");
  await type(page, "77");
  await expect(page.locator("main").getByRole("alert")).toContainText("PIN incorrecto. Te quedan 2 intentos.");
  await shoot(page, "07-kiosco-pin-incorrecto");
  await type(page, "0909");
  await expect(page.getByRole("heading", { name: "Hola, Nora." })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Entrar/ }).click();
  await expect(page.getByText("Registro exitoso")).toBeVisible();
  await shoot(page, "08-kiosco-exito");
  const [e] = await q<{ employee_id: string; m: string; evidence_path: string; scene_path: string }>("select employee_id, identification_method m, evidence_path, scene_path from public.attendance_events");
  expect(e).toMatchObject({ employee_id: ids.nora, m: "pin_foto" });
  expect(sb.files.has(e.evidence_path) && sb.files.has(e.scene_path)).toBe(true);
  // Vuelve sola a la pantalla de espera.
  await expect(page.getByText("Registro facial")).toBeVisible({ timeout: 15_000 });
});

test("panel: la marcación con PIN muestra método, motivo y foto", async ({ page }) => {
  await login(page);
  const day = (await q<{ d: string }>("select work_date::text d from public.attendance_events"))[0].d;
  await page.goto(`/dashboard?desde=${day}&hasta=${day}`);
  await page.getByRole("row", { name: /Nora Nueva/ }).first().click();
  const modal = page.getByRole("dialog", { name: "Fotos de Nora Nueva" });
  await expect(modal).toContainText("PIN de respaldo con fotografía");
  await expect(modal).toContainText("Coincidencia facial ambigua");
  const photo = modal.getByRole("img", { name: "Escena: Entrada" });
  await expect.poll(() => photo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(480);
  await modal.getByText("Motivo: Coincidencia facial ambigua").scrollIntoViewIfNeeded();
  await shoot(page, "09-evidencia-en-asistencia");
  await page.goto("/dashboard/configuracion-asistencia");
  await expect(page.getByRole("heading", { name: "Últimas marcaciones con PIN" }).locator("..")).toContainText("Nora Nueva");
  await page.goto(`/dashboard/asistencia/${ids.nora}/${day}`);
  await expect(page.getByText("PIN de respaldo con fotografía")).toBeVisible();
  await shoot(page, "13-detalle-del-dia");
});

test("kiosco: después del PIN, sin rostro, con dos personas o con otra persona no hay marcación; se puede reintentar", async ({ page }) => {
  await clean();
  await kiosk(page, "personaA");
  await expect(pinScreen(page)).toBeVisible({ timeout: 60_000 });
  await type(page, "135");
  await show(page, "dos");
  await type(page, "7");
  await expect(page.getByRole("heading", { name: "Falta tu foto" })).toBeVisible({ timeout: 20_000 });
  await shoot(page, "10-kiosco-falta-foto");
  await show(page, "negra");
  await page.getByRole("button", { name: "Tomar la foto otra vez" }).click();
  await expect(page.getByRole("heading", { name: "Mira a la cámara" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Falta tu foto" })).toBeVisible({ timeout: 20_000 });
  await show(page, "personaB");
  await page.getByRole("button", { name: "Tomar la foto otra vez" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("cambió", { timeout: 20_000 });
  expect(await q("select 1 from public.attendance_events")).toHaveLength(0);
  expect([...sb.files.keys()].filter((k) => k.startsWith("eventos/")).length).toBe(2); // solo la de la marcación anterior
  await show(page, "personaA");
  await page.getByRole("button", { name: "Tomar la foto otra vez" }).click();
  await expect(page.getByRole("heading", { name: "Hola, Lucía." })).toBeVisible({ timeout: 20_000 });
  // Se arrepiente: no queda marcación ni foto suelta.
  await page.getByRole("button", { name: /No soy Lucía/ }).click();
  await expect.poll(() => [...sb.files.keys()].filter((k) => k.startsWith("eventos/")).length).toBe(2);
  expect(await q("select 1 from public.attendance_events")).toHaveLength(0);
});

test("kiosco: cancelar, volver al rostro, abandono por inactividad y bloqueo tras tres intentos", async ({ page }) => {
  await clean();
  await q("update public.employee_pins set failed_attempts = 0, locked_until = null");
  await kiosk(page, "personaA");
  await expect(pinScreen(page)).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByText("Registro facial")).toBeVisible();
  await expect(pinScreen(page)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Volver a intentar reconocimiento facial" }).click();
  await expect(pinScreen(page)).toBeHidden();
  await expect(pinScreen(page)).toBeVisible({ timeout: 30_000 });
  // Escribe dos números y se queda quieto: a los 20 s se cancela solo y se borran.
  await type(page, "13");
  await show(page, "personaA");
  await expect(pinScreen(page)).toBeHidden({ timeout: 26_000 });
  expect(await q("select 1 from public.kiosk_pin_sessions where closed_at is null")).toHaveLength(0);
  await expect(pinScreen(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status", { name: "PIN: 0 de 4 números escritos" })).toBeVisible();
  for (const pin of ["2222", "3333", "4444"]) {
    await expect(page.getByRole("button", { name: "2", exact: true })).toBeEnabled();
    await type(page, pin);
    await page.waitForTimeout(400);
  }
  await expect(page.getByText(/El PIN queda en pausa 5 minutos/)).toBeVisible();
  await shoot(page, "11-kiosco-bloqueado");
  expect(await q("select 1 from public.employee_pins where locked_until > now()")).toHaveLength(2);
});

test("kiosco: se corta la conexión al enviar el PIN y luego la foto; no hay marcaciones a medias", async ({ page }) => {
  await clean();
  await q("update public.employee_pins set failed_attempts = 0, locked_until = null");
  await kiosk(page, "personaA");
  await expect(pinScreen(page)).toBeVisible({ timeout: 60_000 });
  await page.route("**/api/kiosk/pin/verify", (r) => r.abort());
  await type(page, "0909");
  await expect(page.locator("main").getByRole("alert")).toContainText("Sin conexión");
  await page.unroute("**/api/kiosk/pin/verify");
  await page.route("**/api/kiosk/pin/photo", (r) => r.abort());
  await type(page, "0909");
  await expect(page.getByRole("heading", { name: "Falta tu foto" })).toBeVisible({ timeout: 20_000 });
  expect(await q("select 1 from public.kiosk_challenges where identified_at is not null")).toHaveLength(0);
  await page.unroute("**/api/kiosk/pin/photo");
  await page.getByRole("button", { name: "Tomar la foto otra vez" }).click();
  await expect(page.getByRole("heading", { name: "Hola, Nora." })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Entrar/ }).click();
  await expect(page.getByText("Registro exitoso")).toBeVisible();
  expect(await q("select 1 from public.attendance_events")).toHaveLength(1);
});

test("kiosco: si la cámara se desconecta a mitad del PIN, no usa el cuadro congelado y no marca", async ({ page }) => {
  await clean();
  await q("update public.employee_pins set failed_attempts = 0, locked_until = null");
  const before = [...sb.files.keys()].filter((k) => k.startsWith("eventos/")).length;
  await kiosk(page, "personaA");
  await expect(pinScreen(page)).toBeVisible({ timeout: 60_000 });
  await type(page, "090");
  await unplug(page);
  await type(page, "9");
  await expect(page.locator("main").getByRole("alert")).toContainText("La cámara se desconectó", { timeout: 15_000 });
  await page.getByRole("button", { name: "Tomar la foto otra vez" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("La cámara se desconectó", { timeout: 15_000 });
  expect(await q("select 1 from public.attendance_events")).toHaveLength(0);
  expect([...sb.files.keys()].filter((k) => k.startsWith("eventos/")).length).toBe(before);
});

test("kiosco: sin rostro no pasa nada y sin cámara lo avisa", async ({ page, context }) => {
  await kiosk(page, "nadie");
  await expect(page.getByRole("heading", { name: "Acércate a la cámara para marcar" })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  await expect(page.getByRole("heading", { name: "Acércate a la cámara para marcar" })).toBeVisible();
  const other = await context.newPage();
  await installCamera(other, img, "nadie");
  await other.addInitScript(() => void ((window as unknown as { __cam: { off: boolean } }).__cam.off = true));
  await other.goto("/marcar?sucursal=pucara");
  await expect(other.getByText("No se encontró ninguna cámara conectada.")).toBeVisible({ timeout: 60_000 });
});

test("tamaños: el PIN del kiosco y el panel caben sin desbordarse", async ({ page }) => {
  await clean();
  await q("update public.employee_pins set failed_attempts = 0, locked_until = null");
  await kiosk(page, "personaA");
  await expect(pinScreen(page)).toBeVisible({ timeout: 60_000 });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  for (const [w, h] of [[1280, 720], [1366, 768], [1920, 1080], [1024, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    expect(await fits(), `${w}x${h}`).toBe(true);
    await expect(page.getByRole("button", { name: "0", exact: true }), `${w}x${h}`).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Volver a intentar reconocimiento facial" }), `${w}x${h}`).toBeInViewport({ ratio: 1 });
  }
  await login(page);
  await page.goto("/dashboard/configuracion-asistencia");
  for (const [w, h, name] of [[390, 844, "telefono"], [820, 1180, "tablet"], [1366, 768, "laptop"]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await expect(page.getByRole("heading", { name: "Configuración de asistencia" })).toBeVisible();
    expect(await fits(), name).toBe(true);
    await shoot(page, `12-panel-${name}`);
  }
});
