import { test } from "@playwright/test";
test("diag guardar", async ({ page }) => {
  await page.goto("/demo/calendario?mes=2026-12");
  console.log("DIAG ancho", await page.evaluate(() => innerWidth + " " + document.documentElement.scrollWidth + " " + [...document.querySelectorAll("main *, header *")].filter((e) => e.getBoundingClientRect().right > 320.5).map((e) => e.tagName + "." + String(e.className).slice(0, 40)).slice(0, 12).join(" | ")));
  await page.screenshot({ path: "test-results/diag/calendario.png" });
  await page.getByRole("button", { name: /^miércoles 9 de diciembre de 2026/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Agregar feriado o jornada este día/ }).click();
  const info = () => page.evaluate(() => {
    const r = (e: Element | null) => { if (!e) return null; const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); };
    const g = [...document.querySelectorAll("button")].find((b) => b.textContent === "Guardar")!;
    const b = g.getBoundingClientRect();
    const m = document.querySelector(".jc-modal")!;
    const a = document.querySelector(".jc-modal-actions")!;
    const cs = getComputedStyle(a), ms = getComputedStyle(m);
    const hits = []; for (let y = 0; y < innerHeight + 200; y += 40) { const h = document.elementFromPoint(b.x + b.width / 2, y); hits.push(y + ":" + (h ? h.tagName + "." + (h.id || h.className).toString().slice(0, 24) : "-")); }
    const at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return JSON.stringify({ g: r(g), modal: r(m), actions: r(a), overlay: r(document.querySelector(".jc-overlay")), st: m.scrollTop, sh: m.scrollHeight, ch: m.clientHeight, ot: document.querySelector(".jc-overlay")!.scrollTop, pos: cs.position, z: cs.zIndex, bottom: cs.bottom, mh: ms.maxHeight, of: ms.overflowY, inner: [innerWidth, innerHeight], doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth], vv: [visualViewport!.width, visualViewport!.height, visualViewport!.offsetLeft, visualViewport!.offsetTop, visualViewport!.scale], at: at?.outerHTML.slice(0, 120), hits, anims: document.getAnimations().map((x) => (x as CSSAnimation).animationName + x.playState).slice(0, 12) });
  });
  for (const t of [100, 700, 1500]) { await page.waitForTimeout(t); console.log("DIAG", t, await info()); }
  await page.screenshot({ path: "test-results/diag/guardar-1.png" });
  await page.getByRole("button", { name: "Guardar" }).click({ timeout: 4000 }).catch((e) => console.log("DIAG click", String(e).slice(0, 900)));
  await page.screenshot({ path: "test-results/diag/guardar-2.png" });
});
