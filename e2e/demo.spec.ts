import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";

/** Modo demostración: calendario, filtros y Excel con datos simulados. */
test.describe("modo demostración", () => {
  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  test("calendario: ver mes, detalle del día y validación del formulario", async ({ page }) => {
    await page.goto("/demo/calendario?mes=2026-12");
    await expect(page.getByRole("heading", { name: "Calendario laboral" })).toBeVisible();
    await expect(page.getByText("MODO DEMOSTRACIÓN")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Diciembre 2026" })).toBeVisible();
    // Navidad aparece en la lista del mes como día cerrado.
    await expect(page.getByRole("button", { name: /Navidad/ }).first()).toBeVisible();
    // Abrir el 17 de diciembre: horario general de ambas sucursales.
    await page.getByRole("button", { name: /^jueves 17 de diciembre de 2026/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Pucará")).toBeVisible();
    await expect(dialog.getByText(/07:00–17:00 · con almuerzo · Obligatoria/).first()).toBeVisible();
    await dialog.getByRole("button", { name: /Agregar feriado o jornada este día/ }).click();
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Escribe un nombre (mín. 2 letras).")).toBeVisible();
  });

  test("calendario: crear una jornada especial y verla en el panel", async ({ page }) => {
    await page.goto("/demo/calendario?mes=2026-12");
    await page.getByRole("button", { name: /^miércoles 9 de diciembre de 2026/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Agregar feriado o jornada este día/ }).click();
    await page.getByLabel("Nombre").fill("Prueba E2E");
    await page.getByLabel("Tipo").selectOption("especial");
    await page.getByLabel("Modalidad").selectOption("obligatoria");
    await page.getByLabel("Entrada", { exact: true }).fill("08:00");
    await page.getByLabel("Salida", { exact: true }).fill("12:00");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByRole("button", { name: /Prueba E2E/ }).first()).toBeVisible();
    await page.goto("/demo?desde=2026-12-09&hasta=2026-12-09&jornada=especial");
    await expect(page.getByText(/Jornada especial: Prueba E2E/).filter({ visible: true }).first()).toBeVisible();
  });

  test("filtros del panel: tipo de jornada y estado", async ({ page }) => {
    await page.goto("/demo?desde=2026-12-01&hasta=2026-12-12&jornada=sabado");
    // Cada fila lleva la etiqueta «Sábado» bajo la fecha y no hay otros días.
    await expect(page.getByText("Sábado", { exact: true }).filter({ visible: true }).first()).toBeVisible();
    // Ninguna fila de domingo (la etiqueta de domingo empieza con «Domingo»).
    expect(await page.locator("span[title^=Domingo]").filter({ visible: true }).count()).toBe(0);
    await page.goto("/demo?desde=2026-11-01&hasta=2026-11-30&estado=atrasos");
    await expect(page.getByText(/Con atraso/).filter({ visible: true }).first()).toBeVisible();
    // Con «Atrasos» solo quedan filas con atraso: ninguna «A tiempo».
    expect(await page.getByText("A tiempo", { exact: true }).filter({ visible: true }).count()).toBe(0);
  });

  test("Excel: descarga real con nombre y 6 hojas", async ({ page }) => {
    await page.goto("/demo?desde=2026-11-01&hasta=2026-11-30");
    await page.getByRole("button", { name: /Descargar Excel/ }).click();
    await page.getByRole("radio", { name: /Mes completo/ }).check();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /Descargar .xlsx/ }).click()]);
    expect(download.suggestedFilename()).toMatch(/^JerezCons_DEMO_Asistencia_\w+_\d{4}\.xlsx$/);
    const path = await download.path();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Resumen general", "Marcaciones detalladas", "Horas suplementarias", "Sábados", "Domingos", "Feriados"]);
  });

  test("móvil: sin desbordes horizontales", async ({ page }) => {
    for (const url of ["/demo", "/demo/calendario?mes=2026-12"]) {
      await page.goto(url);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    }
  });
});
