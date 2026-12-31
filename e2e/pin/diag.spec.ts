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

test.afterEach(async ({ page }, info) => {
  const l = await page.evaluate(() => (window as unknown as { __l?: string[] }).__l ?? ["SIN REGISTRO"]);
  console.log("DIAG", info.status, page.url(), l.filter((x) => info.status !== "passed" || /touchstart|touchmove/.test(x)).slice(-90).join("\n"));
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
  await page.evaluate(() => {
    const w = window as unknown as { __l: string[] }; w.__l = [];
    const log = (t: string) => w.__l.push(Math.round(performance.now()) + " " + t);
    for (const n of ["touchstart", "touchmove", "touchend", "touchcancel", "click", "scroll", "pointercancel"]) document.addEventListener(n, (e) => {
      const t = (e as TouchEvent).changedTouches?.[0]; const el = e.target as Element;
      let chain = ""; if (n === "touchstart") for (let x: Element | null = el; x && x !== document.body; x = x.parentElement) { const c = getComputedStyle(x); if (x.scrollLeft > 0 || c.touchAction !== "auto") chain += x.className + "/" + x.scrollLeft + "/" + c.touchAction + ";"; }
      log(n + " ts=" + Math.round(e.timeStamp) + " " + (t ? Math.round(t.clientX) + "," + Math.round(t.clientY) : "") + " " + (el.tagName ?? "doc") + " " + chain + (n === "touchstart" ? " win=" + [...document.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]")].map((x) => x.outerHTML.slice(0, 80) + x.getClientRects().length) + " vv=" + visualViewport!.offsetLeft + " sel=" + getSelection() : ""));
    }, { capture: true, passive: true });
    new MutationObserver(() => log("menu=" + !!document.querySelector(".jc-more-sheet"))).observe(document.querySelector(".jc-tabbar")!.parentElement!, { childList: true, subtree: true });
  });
  const menu = page.getByRole("menu", { name: "Más secciones" });
  await page.screenshot({ path: "test-results/menu/facial-1-antes.png" });
  await swipe(page, [150, 560], [300, 560]);
  await expect(menu).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/menu/facial-2-abierto.png" });
  // Con «Más» abierto, volver a deslizar no lo cierra.
  await swipe(page, [150, 300], [300, 300]);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  const middle = 560;
  // Abre por el medio, y también si el dedo sube un poco.
  for (const end of [middle, middle - 40]) {
    await swipe(page, [150, middle], [300, end]);
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
  // Un gesto muy rápido, con pocos avisos del dedo, también cuenta.
  await swipe(page, [100, middle], [330, middle], 0, 2);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  // Hacia la izquierda y desde el borde (ahí el teléfono vuelve atrás), no.
  await swipe(page, [300, middle], [120, middle]);
  await swipe(page, [6, middle], [200, middle]);
  await page.waitForTimeout(400);
  await expect(menu).toBeHidden();

  await addZones(page);
  // Subir y bajar la página sigue igual.
  await swipe(page, [200, 700], [215, 500]);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(80);
  await expect(menu).toBeHidden();
  // Una tabla movida hacia un lado primero vuelve a su comienzo; desde ahí, el mismo gesto abre el menú.
  const wide = page.locator("#zona-ancha");
  await swipe(page, [320, 340], [80, 340]);
  await expect.poll(() => wide.evaluate((el) => el.scrollLeft)).toBeGreaterThan(80);
  await swipe(page, [80, 340], [320, 340]);
  await page.waitForTimeout(400);
  await expect(menu).toBeHidden();
  await wide.evaluate((el) => el.scrollTo({ left: 0, behavior: "instant" }));
  await swipe(page, [80, 340], [320, 340]);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  // También encima de un campo, sin tocar lo que ya estaba escrito, y encima de un botón, sin presionarlo.
  await page.locator("#zona-campo").fill("125 cajas");
  await swipe(page, [80, 445], [320, 445]);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator("#zona-campo")).toHaveValue("125 cajas");
  await swipe(page, [80, 505], [320, 505]);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator("#zona-boton")).toHaveText("Sin presionar");
  // Dejar el dedo quieto en un campo es para mover el cursor: no abre.
  await swipe(page, [80, 445], [320, 445], 600);
  await page.waitForTimeout(400);
  await expect(menu).toBeHidden();
});
