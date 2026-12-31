import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "../../tests/db/pin-datos";
import { type LocalSupabase, startLocalSupabase } from "../../tests/db/supabase-local";

/** En el teléfono, «Más» se abre deslizando el dedo hacia la derecha. Panel real con el Supabase de pruebas local. */
let sb: LocalSupabase;
const LOGIN = { email: "admin@prueba.test", password: "clave-ficticia-1" };
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

test.beforeAll(async () => {
  sb = await startLocalSupabase({ port: 54399, skip: ["20261214000020_calendario_laboral.sql"] });
  await sb.addUser({ id: ADMIN, ...LOGIN });
  await sb.db.query("insert into public.admin_users (user_id, email, full_name) values ($1, $2, 'Admin Prueba')", [ADMIN, LOGIN.email]);
  await sb.db.query("insert into public.branches (code, name) values ('pucara', 'Pucará'), ('rumicucho', 'Rumicucho') on conflict do nothing");
  await sb.db.query("insert into public.settings (id) values (1) on conflict do nothing");
});
test.afterAll(() => sb.stop());

/** Un dedo de verdad: pasa por el mismo camino que en el teléfono, con el desplazamiento del navegador incluido. */
async function swipe(page: Page, from: [number, number], to: [number, number], hold = 0, steps = 12) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from[0], y: from[1] }] });
  await page.waitForTimeout(hold);
  for (let step = 1; step <= steps; step++) {
    const at = (axis: 0 | 1) => from[axis] + ((to[axis] - from[axis]) * step) / steps;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at(0), y: at(1) }] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Encima de la página: una tabla ancha, un campo y un botón. Debajo, espacio para que la página baje. */
const addZones = (page: Page) =>
  page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div style="height:2000px"></div>
       <div id="zona-ancha" style="position:fixed;z-index:25;left:0;right:0;top:300px;height:90px;overflow-x:auto;background:#fff"><div style="width:1600px;height:70px">Tabla ancha</div></div>
       <input id="zona-campo" aria-label="Campo de prueba" style="position:fixed;z-index:25;left:0;width:100%;top:420px;height:50px;font-size:16px;background:#fff" />
       <button id="zona-boton" type="button" onclick="this.textContent='Presionado'" style="position:fixed;z-index:25;left:0;width:100%;top:480px;height:50px;background:#fff">Sin presionar</button>`,
    );
  });

test("diag deslizar hacia la derecha abre «Más»", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Correo electrónico").fill(LOGIN.email);
  await page.getByLabel("Contraseña").fill(LOGIN.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await page.waitForURL("**/dashboard");
  const more = page.getByRole("button", { name: "Más", exact: true });
  await expect(more).toBeVisible();
  await page.waitForTimeout(1200);
  const menu = page.getByRole("menu", { name: "Más secciones" });
  await page.evaluate(() => {
    const w = window as unknown as { __l: string[] }; w.__l = [];
    const log = (t: string) => w.__l.push(Math.round(performance.now()) + " " + t);
    for (const n of ["touchstart", "touchmove", "touchend", "touchcancel", "click", "scroll", "pointercancel"]) document.addEventListener(n, (e) => {
      const t = (e as TouchEvent).changedTouches?.[0]; const el = e.target as Element;
      let chain = ""; if (n === "touchstart") for (let x: Element | null = el; x && x !== document.body; x = x.parentElement) { const c = getComputedStyle(x); if (x.scrollLeft > 0 || c.touchAction !== "auto") chain += x.className + "/" + x.scrollLeft + "/" + c.touchAction + ";"; }
      log(n + " " + (t ? Math.round(t.clientX) + "," + Math.round(t.clientY) : "") + " " + (el.tagName ?? "doc") + " " + chain + (n === "touchstart" ? " win=" + [...document.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]")].map((x) => x.outerHTML.slice(0, 80) + x.getClientRects().length) + " vv=" + visualViewport!.offsetLeft + " sel=" + getSelection() : ""));
    }, { capture: true, passive: true });
    new MutationObserver(() => log("menu=" + !!document.querySelector(".jc-more-sheet"))).observe(document.querySelector(".jc-tabbar")!.parentElement!, { childList: true, subtree: true });
  });
  page.on("framenavigated", (f) => console.log("DIAG nav", f.url()));
  page.on("console", (m) => console.log("DIAG consola", m.text().slice(0, 200)));
  const m = 560;
  for (let i = 0; i < 16; i++) {
    const end = i % 2 ? m - 40 : m;
    await swipe(page, [150, m], [300, end]);
    const ok = await expect(menu).toBeVisible({ timeout: 1500 }).then(() => true, () => false);
    const l = await page.evaluate(() => (window as unknown as { __l?: string[] }).__l?.splice(0) ?? ["SIN REGISTRO"]);
    console.log("DIAG gesto", i, end, ok, ok ? "" : "\n" + l.join("\n"));
    if (!ok) await page.screenshot({ path: `test-results/diag/gesto-${i}.png` });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
});
