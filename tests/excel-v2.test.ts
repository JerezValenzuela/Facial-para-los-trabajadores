/**
 * Excel v2 (6 hojas) con los datos SIMULADOS de la demostración: coincidencia exacta
 * con el dashboard, acumulados > 24 h, saldos negativos y sin doble conteo.
 */
import { describe, expect, it } from "vitest";
import { buildAttendanceWorkbook, safeText, signedHM } from "@/lib/attendance/excel";
import { summarizeByEmployee } from "@/lib/attendance/calc";
import type { ReportFilters } from "@/lib/attendance/filters";
import { buildDemoReport } from "@/lib/demo/data";
import { isDemoEnabled } from "@/lib/demo/enabled";
import { loadWorkbook, minutes, table } from "./excel-helpers";

const NOW = new Date("2027-01-01T17:00:00Z");
const filters = (over: Partial<ReportFilters> = {}): ReportFilters => ({
  from: "2026-11-01",
  to: "2026-12-31",
  branchId: null,
  employeeId: null,
  onlyIssues: false,
  dayType: "todas",
  state: "todos",
  ...over,
});

describe("utilidades del Excel", () => {
  it("saldos con signo como h:mm (sin #####)", () => {
    expect(signedHM(-90)).toBe("-1:30");
    expect(signedHM(90)).toBe("1:30");
    expect(signedHM(0)).toBe("0:00");
    expect(signedHM(-5)).toBe("-0:05");
    expect(signedHM(1505)).toBe("25:05");
    expect(signedHM(null)).toBeNull();
  });
  it("protege contra inyección de fórmulas", () => {
    for (const bad of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "\tx", "\rx"]) expect(safeText(bad)).toBe(`'${bad}`);
    expect(safeText("Normal")).toBe("Normal");
  });
});

describe("Excel con 6 hojas (datos simulados)", () => {
  it("30-32-37: seis hojas, > 24 h, coincide con el dashboard y no cuenta dos veces", async () => {
    const report = buildDemoReport(filters(), [], NOW);
    const dash = summarizeByEmployee(report.rows);
    const buf = await buildAttendanceWorkbook(report, filters(), new Map(), { demo: true });
    const wb = await loadWorkbook(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Resumen general", "Marcaciones detalladas", "Horas suplementarias", "Sábados", "Domingos", "Feriados"]);

    // Encabezado, autofiltro y encabezados congelados en todas.
    for (const ws of wb.worksheets) {
      expect(ws.getCell("A1").value).toBe("JerezCons");
      expect(String(ws.getCell("A3").value)).toContain("DATOS SIMULADOS");
      expect(String(ws.getCell("A4").value)).toMatch(/^Generado: /);
      expect(ws.autoFilter).toBeTruthy();
      expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 5 });
    }

    // Resumen general = dashboard, trabajador por trabajador y en el total.
    const r = table(wb.getWorksheet("Resumen general")!);
    const totalRow = r.dataRows.at(-1)!;
    expect(String(r.cell(totalRow, "Trabajador").value)).toMatch(/^TOTAL/);
    expect(minutes(r.cell(totalRow, "Total horas contables").value)).toBe(dash.total.workedMinutes);
    expect(minutes(r.cell(totalRow, "Total horas efectivamente trabajadas").value)).toBe(dash.total.realWorkedMinutes);
    expect(minutes(r.cell(totalRow, "Horas ordinarias").value)).toBe(dash.total.ordinaryMinutes);
    expect(minutes(r.cell(totalRow, "Horas sábados").value)).toBe(dash.total.saturdayMinutes);
    expect(minutes(r.cell(totalRow, "Horas domingos").value)).toBe(dash.total.sundayMinutes);
    expect(minutes(r.cell(totalRow, "Horas feriados").value)).toBe(dash.total.holidayMinutes);
    expect(r.cell(totalRow, "Suplementarias (min)").value).toBe(dash.total.supplementaryMinutes);
    expect(r.cell(totalRow, "Horas suplementarias").value).toBe(signedHM(dash.total.supplementaryMinutes));
    expect(r.cell(totalRow, "Minutos de atraso").value).toBe(dash.total.lateMinutes);
    expect(r.cell(totalRow, "Faltas injustificadas").value).toBe(dash.total.unjustifiedAbsences);
    expect(r.cell(totalRow, "Jornadas incompletas").value).toBe(dash.total.incompleteDays);
    for (const e of dash.employees) {
      const row = r.dataRows.find((x) => r.cell(x, "Trabajador").value === e.employeeName)!;
      expect(minutes(r.cell(row, "Total horas contables").value)).toBe(e.workedMinutes);
      expect(r.cell(row, "Suplementarias (min)").value).toBe(e.supplementaryMinutes);
    }
    // 31: acumulado de más de 24 h con [h]:mm (no vuelve a 0 a las 24 h).
    expect(dash.total.workedMinutes).toBeGreaterThan(24 * 60 * 10);
    expect(r.cell(totalRow, "Total horas contables").numFmt).toBe("[h]:mm");

    // 37: cada día cae en UN solo acumulador y las suplementarias son solo de lunes a viernes.
    for (const row of report.rows) {
      const buckets = [row.ordinaryMinutes, row.saturdayMinutes, row.sundayMinutes, row.holidayMinutes].filter((m) => m > 0);
      expect(buckets.length).toBeLessThanOrEqual(1);
      if (row.dayCategory !== "ordinaria") expect(row.supplementaryMinutes).toBeNull();
    }

    // Hojas por tipo: sus totales = acumuladores del dashboard.
    const sumSheet = (name: string, col: string) => {
      const t = table(wb.getWorksheet(name)!);
      const last = t.dataRows.at(-1)!;
      expect(t.cell(last, t.headers[0]).value).toBe("TOTAL");
      return minutes(t.cell(last, col).value);
    };
    expect(sumSheet("Sábados", "Tiempo trabajado")).toBe(dash.total.saturdayMinutes);
    expect(sumSheet("Domingos", "Tiempo trabajado")).toBe(dash.total.sundayMinutes);
    expect(sumSheet("Feriados", "Tiempo trabajado")).toBe(dash.total.holidayMinutes);
    const s = table(wb.getWorksheet("Horas suplementarias")!);
    expect(s.cell(s.dataRows.at(-1)!, "Saldo neto (min)").value).toBe(dash.total.supplementaryMinutes);

    // Feriados de la demo (2 y 3 de noviembre) y Navidad cerrada (sin filas).
    const f = table(wb.getWorksheet("Feriados")!);
    const names = f.dataRows.slice(0, -1).map((x) => String(f.cell(x, "Nombre del feriado").value));
    expect(names.some((n) => n.startsWith("Día de los Difuntos"))).toBe(true);
    expect(report.rows.some((x) => x.date === "2026-12-25")).toBe(false);

    // Ningún dato biométrico ni cédula en el libro.
    for (const ws of wb.worksheets) {
      ws.eachRow((row) =>
        row.eachCell((c) => {
          expect(String(c.value ?? "")).not.toMatch(/descriptor|embedding|0000000000/);
        }),
      );
    }

    // La observación que parece fórmula sale como texto.
    const d = table(wb.getWorksheet("Marcaciones detalladas")!);
    const obs = d.dataRows.map((x) => d.cell(x, "Observaciones").value).filter(Boolean);
    expect(obs).toContain("'=Texto que parece fórmula (simulado): se exporta como texto.");
  });

  it("saldo negativo visible y con su columna auxiliar en minutos", async () => {
    const report = buildDemoReport(filters(), [], NOW);
    const neg = report.rows.find((r) => (r.supplementaryMinutes ?? 0) < 0)!;
    expect(neg).toBeTruthy();
    const buf = await buildAttendanceWorkbook(report, filters());
    const d = table((await loadWorkbook(buf)).getWorksheet("Marcaciones detalladas")!);
    const row = d.dataRows.find(
      (x) => (d.cell(x, "Fecha").value as Date)?.toISOString?.().slice(0, 10) === neg.date && d.cell(x, "Trabajador").value === neg.employeeName,
    )!;
    expect(d.cell(row, "Horas suplementarias").value).toBe(signedHM(neg.supplementaryMinutes));
    expect(String(d.cell(row, "Horas suplementarias").value)).toMatch(/^-\d+:\d{2}$/);
    expect(d.cell(row, "Suplementarias (min)").value).toBe(neg.supplementaryMinutes);
  });

  it("filtros: sucursal efectiva, tipo de jornada y estado (igual que el dashboard)", () => {
    const all = buildDemoReport(filters(), [], NOW).rows;
    const sundays = buildDemoReport(filters({ dayType: "domingo" }), [], NOW).rows;
    expect(sundays.length).toBeGreaterThan(0);
    expect(sundays.every((r) => r.weekdayCategory === "domingo")).toBe(true);
    // El trabajador de fin de semana aparece en Pucará los domingos.
    const puc = buildDemoReport(filters({ branchId: "d0000000-0000-4000-8000-0000000000b1", dayType: "domingo" }), [], NOW).rows;
    expect(puc.some((r) => r.employeeName === "Juan Carlos (simulado)")).toBe(true);
    const late = buildDemoReport(filters({ state: "atrasos" }), [], NOW).rows;
    expect(late.every((r) => r.lateMinutes > 0)).toBe(true);
    expect(late.length).toBe(all.filter((r) => !r.annulment && r.lateMinutes > 0).length);
    const absent = buildDemoReport(filters({ state: "ausencias" }), [], NOW).rows;
    expect(absent.every((r) => r.absent && r.mandatory)).toBe(true);
  });
});

describe("modo demostración", () => {
  it("nunca se activa en producción", () => {
    expect(isDemoEnabled({ VERCEL_ENV: "production", DEMO_MODE: "1", NODE_ENV: "development" })).toBe(false);
    expect(isDemoEnabled({ VERCEL_ENV: "preview" })).toBe(true);
    expect(isDemoEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(isDemoEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(isDemoEnabled({ NODE_ENV: "production", DEMO_MODE: "1" })).toBe(true);
    expect(isDemoEnabled({ VERCEL_ENV: "otro" })).toBe(false);
  });
});
