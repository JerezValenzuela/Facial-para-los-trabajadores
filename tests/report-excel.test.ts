import { describe, expect, it } from "vitest";
import { loadWorkbook, minutes, table } from "./excel-helpers";
import { attachmentDisposition, buildAttendanceWorkbook, excelFileName } from "@/lib/attendance/excel";
import { buildDailyReport } from "@/lib/attendance/calc";
import { lastMonthRange, parseReportFilters, thisMonthRange, type ReportFilters } from "@/lib/attendance/filters";
import type { ReportData } from "@/lib/attendance/report-data";

const ec = (date: string, time: string) => new Date(`${date}T${time}-05:00`).toISOString();

describe("filtros del reporte", () => {
  const now = new Date("2026-10-05T17:00:00Z");
  it("por defecto: solo el día de hoy", () => {
    expect(parseReportFilters({}, now)).toMatchObject({ from: "2026-10-05", to: "2026-10-05", branchId: null });
  });
  it("con solo una fecha 'hasta', muestra ese día", () => {
    expect(parseReportFilters({ hasta: "2026-10-01" }, now)).toMatchObject({ from: "2026-10-01", to: "2026-10-01" });
  });
  it("invierte fechas cruzadas y limita el rango a 93 días", () => {
    expect(parseReportFilters({ desde: "2026-10-05", hasta: "2026-10-01" }, now)).toMatchObject({ from: "2026-10-01", to: "2026-10-05" });
    expect(parseReportFilters({ desde: "2025-01-01", hasta: "2026-10-05" }, now).from).toBe("2026-07-05");
  });
  it("“Este mes” y “Mes pasado” se calculan solos (incluye cambio de año y febrero)", () => {
    expect(thisMonthRange("2026-10-19")).toEqual({ from: "2026-10-01", to: "2026-10-19" });
    expect(lastMonthRange("2026-10-19")).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(lastMonthRange("2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(lastMonthRange("2026-03-01")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(lastMonthRange("2028-03-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
  it("selectores Mes y Año (el Excel admite un año completo)", () => {
    expect(parseReportFilters({ mes: "2026-12" }, now)).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    expect(parseReportFilters({ mes: "2027-02" }, now)).toMatchObject({ from: "2027-02-01", to: "2027-02-28" });
    expect(parseReportFilters({ anio: "2027" }, now, { maxDays: 366 })).toMatchObject({ from: "2027-01-01", to: "2027-12-31" });
    expect(parseReportFilters({ mes: "2026-13" }, now)).toMatchObject({ from: "2026-10-05", to: "2026-10-05" });
  });
  it("tipo de jornada y estado: solo valores conocidos", () => {
    expect(parseReportFilters({ jornada: "sabado", estado: "ausencias" }, now)).toMatchObject({ dayType: "sabado", state: "ausencias" });
    expect(parseReportFilters({ jornada: "x", estado: "<script>" }, now)).toMatchObject({ dayType: "todas", state: "todos" });
  });
  it("ignora identificadores inválidos (evita inyección en filtros)", () => {
    expect(parseReportFilters({ sucursal: "' or 1=1 --", empleado: "x" }, now)).toMatchObject({ branchId: null, employeeId: null });
  });
});

describe("exportación a Excel (formato de la hoja detallada)", () => {
  it("filas rojas y amarillas, horas reales de Excel, foto y observaciones", async () => {
    const rows = buildDailyReport({
      employees: [
        { id: "e1", full_name: "Ana Pérez", cedula: "1712345675", branch_id: "b1", position: "Cajera", entry_time: "08:00:00", work_days: [1, 2, 3, 4, 5, 6], entry_times: {}, active: true, created_at: "2026-01-01T00:00:00Z" },
      ],
      events: [
        { employee_id: "e1", event_type: "ENTRADA", occurred_at: ec("2026-10-01", "08:20:00"), work_date: "2026-10-01", branch_id: "b1", evidence_path: "eventos/2026-10-01/entrada.jpg" },
        { employee_id: "e1", event_type: "SALIDA_ALMUERZO", occurred_at: ec("2026-10-01", "13:00:00"), work_date: "2026-10-01", branch_id: "b1" },
        { employee_id: "e1", event_type: "REGRESO_ALMUERZO", occurred_at: ec("2026-10-01", "14:10:00"), work_date: "2026-10-01", branch_id: "b1" },
        { employee_id: "e1", event_type: "SALIDA_FINAL", occurred_at: ec("2026-10-01", "17:00:00"), work_date: "2026-10-01", branch_id: "b1" },
        { employee_id: "e1", event_type: "ENTRADA", occurred_at: ec("2026-10-02", "07:55:00"), work_date: "2026-10-02", branch_id: "b1" },
      ],
      observations: [{ employee_id: "e1", work_date: "2026-10-01", note: "=HYPERLINK(\"http://x\")" }],
      from: "2026-10-01",
      to: "2026-10-02",
      today: "2026-10-05",
      now: new Date("2026-10-05T17:00:00Z"),
      toleranceMinutes: 7,
      lunchAllowedMinutes: 60,
    });
    const report: ReportData = {
      rows,
      branches: [{ id: "b1", name: "Pucará" }],
      employees: [{ id: "e1", full_name: "Ana Pérez", branch_id: "b1", active: true }],
      branchName: new Map([["b1", "Pucará"]]),
      settings: { entry_tolerance_minutes: 7, lunch_allowed_minutes: 60, lunch_tolerance_minutes: 0, default_exit_time: "17:00:00", half_day_exit_time: "13:00:00", no_lunch_after_time: "12:30:00", day_close_time: "18:30:00" },
      tolerancePeriods: [],
      jornadaConfig: { branchSchedules: [], calendar: [], employeeDays: [] },
      calendarAvailable: false,
      totals: { rows: rows.length, late: 1, lunchExcess: 1, incomplete: 1, permissions: 0, absences: 0, earlyExits: 0 },
    };
    const jpeg = Buffer.from(
      "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
      "base64",
    );
    const buf = await buildAttendanceWorkbook(
      report,
      { from: "2026-10-01", to: "2026-10-02", branchId: null, employeeId: null, onlyIssues: false, dayType: "todas", state: "todos" },
      new Map([["eventos/2026-10-01/entrada.jpg", jpeg]]),
      { openSummary: false },
    );
    const wb = await loadWorkbook(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Resumen general", "Marcaciones detalladas", "Horas suplementarias", "Sábados", "Domingos", "Feriados"]);
    expect(wb.views[0]?.activeTab).toBe(1);
    const ws = wb.getWorksheet("Marcaciones detalladas")!;
    expect(ws.getCell("A1").value).toBe("JerezCons");
    const t = table(ws);
    const red = t.dataRows.find((r) => (t.cell(r, "Fecha").value as Date).getUTCDate() === 1)!;
    const yellow = t.dataRows.find((r) => (t.cell(r, "Fecha").value as Date).getUTCDate() === 2)!;
    expect(t.cell(red, "Trabajador").value).toBe("Ana Pérez");
    expect(t.cell(red, "Día de la semana").value).toBe("Jueves");
    // Observación que parece fórmula: se guarda como texto con ' delante (no se ejecuta).
    expect(t.cell(red, "Observaciones").value).toBe("'=HYPERLINK(\"http://x\")");
    expect(t.cell(red, "Minutos de atraso").value).toBe(13);
    expect(t.cell(red, "Horas suplementarias").value).toBe("-0:23");
    expect(t.cell(red, "Suplementarias (min)").value).toBe(-23);
    const entrada = t.cell(red, "Entrada real").value as Date;
    expect([entrada.getUTCHours(), entrada.getUTCMinutes()]).toEqual([8, 20]);
    expect(t.cell(red, "Entrada real").numFmt).toBe("hh:mm");
    expect(t.cell(red, "Tiempo contable").numFmt).toBe("[h]:mm");
    expect((t.cell(red, "Fecha").fill as { fgColor?: { argb?: string } }).fgColor?.argb).toBe("FFFDE2E2");
    expect((t.cell(yellow, "Fecha").fill as { fgColor?: { argb?: string } }).fgColor?.argb).toBe("FFFEF3C7");
    expect(t.cell(yellow, "Salida real").value ?? null).toBeNull(); // no se inventa la salida
    expect(String(t.cell(yellow, "Estado de asistencia").value)).toMatch(/^Incompleto/);
    const images = ws.getImages();
    expect(images).toHaveLength(1);
    expect(Math.floor(images[0].range.tl.nativeCol)).toBe(t.col("Foto") - 1);
    expect(ws.autoFilter).toBeTruthy();
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 5 });
    // Totales = dashboard.
    const totalRow = t.dataRows.at(-1)!;
    expect(t.cell(totalRow, "Trabajador").value).toBe("TOTAL (2 filas)");
    expect(t.cell(totalRow, "Suplementarias (min)").value).toBe(-23);
    expect(minutes(t.cell(totalRow, "Tiempo contable").value)).toBe(450);
  });
});

describe("nombre del Excel al descargar", () => {
  const LUIS = "11111111-1111-4111-8111-111111111111";
  const PEDRO = "33333333-3333-4333-8333-333333333333";
  const report = {
    employees: [
      { id: LUIS, full_name: "Luis Tamayo", branch_id: "b1", active: true },
      { id: PEDRO, full_name: 'Pedro: "El Rápido"', branch_id: "b1", active: false },
    ],
    branchName: new Map([["b1", "Pucará"]]),
  };
  const f = (over: Partial<ReportFilters>): ReportFilters => ({
    from: "2026-12-01",
    to: "2026-12-31",
    branchId: null,
    employeeId: null,
    onlyIssues: false,
    dayType: "todas",
    state: "todos",
    ...over,
  });

  it("mes completo: JerezCons_Asistencia_Diciembre_2026.xlsx", () => {
    expect(excelFileName(report, f({}))).toBe("JerezCons_Asistencia_Diciembre_2026.xlsx");
    expect(excelFileName(report, f({ from: "2027-01-01", to: "2027-12-31" }))).toBe("JerezCons_Asistencia_2027.xlsx");
  });

  it("rango, un día, sucursal, trabajador y tipo de jornada", () => {
    expect(excelFileName(report, f({ from: "2026-12-01", to: "2026-12-13" }))).toBe("JerezCons_Asistencia_01-12-2026_al_13-12-2026.xlsx");
    expect(excelFileName(report, f({ from: "2026-12-13", to: "2026-12-13", branchId: "b1" }))).toBe("JerezCons_Asistencia_13-12-2026_Pucará.xlsx");
    expect(excelFileName(report, f({ employeeId: LUIS, dayType: "sabado" }))).toBe("JerezCons_Asistencia_Diciembre_2026_Luis_Tamayo_Sábados.xlsx");
    expect(excelFileName(report, f({ employeeId: PEDRO, onlyIssues: true }))).toBe("JerezCons_Asistencia_Diciembre_2026_Pedro_El_Rápido_solo_novedades.xlsx");
  });

  it("la descarga conserva tildes y ñ (y deja una copia sin tildes)", () => {
    expect(attachmentDisposition("JerezCons_Asistencia_Diciembre_2026_Pucará.xlsx")).toBe(
      'attachment; filename="JerezCons_Asistencia_Diciembre_2026_Pucara.xlsx"; ' +
        "filename*=UTF-8''JerezCons_Asistencia_Diciembre_2026_Pucar%C3%A1.xlsx",
    );
  });
});
