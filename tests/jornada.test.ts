/**
 * Motor de jornadas (calendario laboral v2): los escenarios pedidos, con datos simulados.
 * Diciembre 2026: lun 07, sáb 12, dom 13, lun 14, sáb 19, dom 20, vie 25.
 */
import { describe, expect, it } from "vitest";
import { buildDailyReport, summarizeByEmployee, type ReportEmployee, type ReportEvent } from "@/lib/attendance/calc";
import { kioskOptions } from "@/lib/attendance/events";
import {
  calendarFor,
  extraEmployeesForBranch,
  resolveJornada,
  type CalendarEntry,
  type JornadaConfig,
} from "@/lib/attendance/jornada";
import { seedBranchSchedules, seedCalendar, weekendWorkerDays } from "@/lib/attendance/jornada-seed";
import { scheduleFromRow } from "@/lib/attendance/schedule";
import { zonedToUtc } from "@/lib/time";

const PUC = "b-pucara";
const RUM = "b-rumicucho";
const FROM = "2026-12-01"; // inicio de vigencia simulado

const emp = (id: string, branch: string, extra: Partial<ReportEmployee> = {}): ReportEmployee => ({
  id,
  full_name: id,
  cedula: "0000000000",
  branch_id: branch,
  position: "Vendedor",
  entry_time: "07:00",
  work_days: [1, 2, 3, 4, 5, 6],
  entry_times: {},
  no_lunch_days: [6],
  active: true,
  created_at: "2026-01-01T12:00:00Z",
  ...extra,
});

const P1 = emp("p1", PUC);
const R1 = emp("r1", RUM);
const JC = emp("jc", RUM, { work_days: [6] });

function config(extra: Partial<JornadaConfig> = {}): JornadaConfig {
  return {
    branchSchedules: seedBranchSchedules({ pucara: PUC, rumicucho: RUM }, FROM),
    calendar: seedCalendar(),
    employeeDays: weekendWorkerDays("jc", RUM, PUC, FROM),
    ...extra,
  };
}
const OPTS = { defaultExitTime: "17:00", halfDayExitTime: "13:00" };
const J = (c: JornadaConfig, e: ReportEmployee, date: string, branchId?: string) =>
  resolveJornada(c, { id: e.id, branchId: e.branch_id, schedule: scheduleFromRow(e) }, date, { ...OPTS, branchId });

const ev = (e: string, type: ReportEvent["event_type"], date: string, time: string, branch: string): ReportEvent => ({
  employee_id: e,
  event_type: type,
  occurred_at: zonedToUtc(date, time).toISOString(),
  work_date: date,
  branch_id: branch,
});

function report(employees: ReportEmployee[], events: ReportEvent[], from: string, to: string, c: JornadaConfig = config(), extra = {}) {
  return buildDailyReport({
    employees,
    events,
    from,
    to,
    today: "2028-01-01",
    now: new Date("2028-01-01T12:00:00Z"),
    toleranceMinutes: 5,
    lunchAllowedMinutes: 60,
    lunchToleranceMinutes: 5,
    assumedExitTime: "17:00",
    halfDayExitTime: "13:00",
    lunchCutoffTime: "12:30",
    dayCloseTime: "18:30",
    jornadaConfig: c,
    ...extra,
  });
}

const holiday = (date: string, over: Partial<CalendarEntry> = {}): CalendarEntry => ({
  id: `cal-${date}`,
  date,
  branchId: null,
  name: "Feriado de prueba",
  kind: "feriado_nacional",
  entryTime: "07:00",
  exitTime: "13:00",
  lunchEnabled: false,
  lunchMinutes: null,
  toleranceMinutes: 5,
  mode: "rotativa",
  notes: null,
  active: true,
  staff: [],
  ...over,
});

describe("horarios generales", () => {
  it("1-2. lunes normal en Pucará y Rumicucho: 07–17 con almuerzo, obligatorio", () => {
    for (const e of [P1, R1]) {
      const j = J(config(), e, "2026-12-14");
      expect(j).toMatchObject({ open: true, authorized: true, mandatory: true, entryTime: "07:00", exitTime: "17:00", lunchExpected: true, category: "ordinaria" });
    }
  });

  it("3. conserva los horarios individuales existentes (hora por día y días sin almuerzo)", () => {
    const special = emp("s1", PUC, { entry_times: { "1": "07:30" }, no_lunch_days: [3, 6] });
    expect(J(config(), special, "2026-12-14").entryTime).toBe("07:30");
    const wed = J(config(), special, "2026-12-16");
    expect(wed).toMatchObject({ entryTime: "07:00", lunchExpected: false, exitTime: "13:00" });
  });

  it("4-5. sábado 07–13 sin almuerzo en ambas sucursales", () => {
    for (const e of [P1, R1]) {
      expect(J(config(), e, "2026-12-19")).toMatchObject({
        open: true, mandatory: true, entryTime: "07:00", exitTime: "13:00", lunchExpected: false, category: "sabado",
      });
    }
  });

  it("6. sábado: el kiosco muestra solo Entrar y Salir", () => {
    const opts = kioskOptions([], { lunchToday: false, hideLunch: true });
    expect(opts.map((o) => o.event)).toEqual(["ENTRADA", "SALIDA_FINAL"]);
    const afterEntry = kioskOptions([{ event_type: "ENTRADA", occurred_at: "2026-12-19T12:00:00Z" }], { lunchToday: false, hideLunch: true });
    expect(afterEntry.find((o) => o.event === "SALIDA_FINAL")?.status).toBe("available");
    // Lunes: siguen los 4 botones.
    expect(kioskOptions([], { lunchToday: true }).length).toBe(4);
  });

  it("7. domingo en Pucará 08–12, rotativo (puede marcar, no es obligatorio)", () => {
    expect(J(config(), P1, "2026-12-20")).toMatchObject({
      open: true, authorized: true, mandatory: false, entryTime: "08:00", exitTime: "12:00", lunchExpected: false, category: "domingo",
    });
  });

  it("8. domingo: Rumicucho cerrado", () => {
    expect(J(config(), R1, "2026-12-20")).toMatchObject({ open: false, authorized: false, mandatory: false });
  });

  it("9. domingo sin faltas para los rotativos; el sábado sí es falta", () => {
    const rows = report([P1], [], "2026-12-19", "2026-12-20");
    expect(rows.map((r) => [r.date, r.absent])).toEqual([["2026-12-19", true]]);
  });
});

describe("jornada individual (Juan Carlos Jerez, por ID)", () => {
  it("10. lunes a viernes: sin faltas, atrasos ni horas pendientes", () => {
    const rows = report([JC], [], "2026-12-14", "2026-12-18");
    expect(rows).toEqual([]);
    expect(J(config(), JC, "2026-12-15")).toMatchObject({ mandatory: false, entryTime: null });
  });

  it("11. sábado en Rumicucho, obligatorio", () => {
    expect(J(config(), JC, "2026-12-19")).toMatchObject({
      branchId: RUM, authorized: true, mandatory: true, entryTime: "07:00", exitTime: "13:00", source: "individual",
    });
    expect(J(config(), JC, "2026-12-19", PUC).authorized).toBe(false);
  });

  it("12. domingo en Pucará: autorizado y reconocible ahí", () => {
    expect(J(config(), JC, "2026-12-20", PUC)).toMatchObject({
      branchId: PUC, authorized: true, mandatory: true, entryTime: "08:00", exitTime: "12:00",
    });
    expect(extraEmployeesForBranch(config(), PUC, "2026-12-20")).toEqual(["jc"]);
    expect(extraEmployeesForBranch(config(), RUM, "2026-12-20")).toEqual([]);
    expect(extraEmployeesForBranch(config(), PUC, "2026-12-19")).toEqual([]);
    const rows = report([JC], [ev("jc", "ENTRADA", "2026-12-20", "08:03:00", PUC), ev("jc", "SALIDA_FINAL", "2026-12-20", "12:00:00", PUC)], "2026-12-20", "2026-12-20");
    expect(rows[0]).toMatchObject({ effectiveBranchId: PUC, lateMinutes: 0, sundayMinutes: 237, supplementaryMinutes: null });
  });

  it("13. ausencia obligatoria de Juan Carlos un domingo", () => {
    const rows = report([JC], [], "2026-12-20", "2026-12-20");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "sin_marcaciones", absent: true, effectiveBranchId: PUC });
  });

  it("14. otros trabajadores de Rumicucho no pueden marcar en Pucará", () => {
    expect(J(config(), R1, "2026-12-20", PUC).authorized).toBe(false);
    expect(J(config(), R1, "2026-12-14", PUC).authorized).toBe(false);
  });

  it("un feriado rotativo en su domingo no le genera falta (no se le asignan feriados)", () => {
    const c = config({ calendar: [holiday("2026-12-20")] });
    expect(J(c, JC, "2026-12-20", PUC)).toMatchObject({ authorized: true, mandatory: false, category: "feriado" });
  });
});

describe("feriados de Ecuador", () => {
  it("15. 07/12/2026 se carga INACTIVO: el lunes se calcula como siempre", () => {
    expect(calendarFor(config(), "2026-12-07", PUC)).toBeNull();
    expect(J(config(), P1, "2026-12-07")).toMatchObject({ category: "ordinaria", mandatory: true });
    // Simulación: activado → feriado local rotativo 07–13 sin almuerzo.
    const active = config({ calendar: seedCalendar().map((c) => (c.date === "2026-12-07" ? { ...c, active: true } : c)) });
    expect(J(active, P1, "2026-12-07")).toMatchObject({
      kind: "feriado_local", category: "feriado", mandatory: false, entryTime: "07:00", exitTime: "13:00", lunchExpected: false,
    });
    const rows = report([P1], [ev("p1", "ENTRADA", "2026-12-07", "07:04:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-07", "13:00:00", PUC)], "2026-12-07", "2026-12-07", active);
    expect(rows[0]).toMatchObject({ holidayMinutes: 356, supplementaryMinutes: null, ordinaryMinutes: 0, lateMinutes: 0 });
  });

  it("16. Navidad 25/12/2026 cerrada en ambas sucursales, sin faltas", () => {
    for (const e of [P1, R1]) expect(J(config(), e, "2026-12-25")).toMatchObject({ open: false, mandatory: false, kind: "cerrado" });
    expect(report([P1, R1], [], "2026-12-25", "2026-12-25")).toEqual([]);
  });

  it("17-19. Año Nuevo, Carnaval y 30/04/2027 (trasladado) son feriados rotativos", () => {
    for (const d of ["2027-01-01", "2027-02-08", "2027-02-09", "2027-04-30"]) {
      expect(J(config(), P1, d)).toMatchObject({ category: "feriado", mode: "rotativa", mandatory: false, entryTime: "07:00", exitTime: "13:00" });
    }
    expect(report([P1], [], "2027-02-08", "2027-02-09")).toEqual([]);
  });

  it("20. Navidad sábado 25/12/2027: cerrado aunque el sábado sea obligatorio", () => {
    expect(J(config(), P1, "2027-12-25")).toMatchObject({ open: false, mandatory: false, weekdayCategory: "sabado" });
  });
});

describe("tolerancia", () => {
  const entry = (time: string, date = "2026-12-14", e = P1, c = config(), extra = {}) =>
    report([e], [ev(e.id, "ENTRADA", date, time, e.branch_id)], date, date, c, extra)[0].lateMinutes;

  it("ejemplos con entrada 07:00 y 5 min de tolerancia", () => {
    expect(entry("06:58:00")).toBe(0);
    expect(entry("07:00:00")).toBe(0);
    expect(entry("07:04:00")).toBe(0);
    expect(entry("07:05:00")).toBe(0); // 21
    expect(entry("07:05:59")).toBe(0);
    expect(entry("07:06:00")).toBe(1); // 22
    expect(entry("07:08:00")).toBe(3);
    expect(entry("07:09:00")).toBe(4);
  });

  it("23. domingo: hasta 08:05 sin atraso; 08:06 atrasado", () => {
    expect(entry("08:05:00", "2026-12-20")).toBe(0);
    expect(entry("08:06:00", "2026-12-20")).toBe(1);
  });

  it("24. tolerancia cambiada a 0 desde una fecha (no cambia los días anteriores)", () => {
    const periods = [
      { starts_on: "2000-01-01", entry_tolerance_minutes: 5, lunch_tolerance_minutes: 5 },
      { starts_on: "2026-12-15", entry_tolerance_minutes: 0, lunch_tolerance_minutes: 5 },
    ];
    expect(entry("07:01:00", "2026-12-14", P1, config(), { tolerancePeriods: periods })).toBe(0);
    expect(entry("07:01:00", "2026-12-16", P1, config(), { tolerancePeriods: periods })).toBe(1);
    // Tolerancia propia del día en el calendario: 0.
    const c = config({ calendar: [holiday("2026-12-16", { kind: "especial", name: "Inventario", toleranceMinutes: 0, mode: "obligatoria" })] });
    expect(entry("07:01:00", "2026-12-16", P1, c)).toBe(1);
  });
});

describe("clasificación de horas", () => {
  it("25. jornada incompleta (sábado sin salida): no se inventa la salida", () => {
    const r = report([P1], [ev("p1", "ENTRADA", "2026-12-19", "07:00:00", PUC)], "2026-12-19", "2026-12-19")[0];
    expect(r).toMatchObject({ status: "incompleto", workedMinutes: null, realWorkedMinutes: null, saturdayMinutes: 0, assumedExit: null });
    expect(summarizeByEmployee([r]).total.incompleteDays).toBe(1);
  });

  it("26. salida anticipada", () => {
    const r = report([P1], [ev("p1", "ENTRADA", "2026-12-19", "07:00:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-19", "12:30:00", PUC)], "2026-12-19", "2026-12-19")[0];
    expect(r).toMatchObject({ earlyExitMinutes: 30, saturdayMinutes: 330 });
  });

  it("27. feriado en sábado: las horas van a feriados (y queda que era sábado)", () => {
    const c = config({ calendar: [holiday("2026-12-19")] });
    const r = report([P1], [ev("p1", "ENTRADA", "2026-12-19", "07:00:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-19", "13:00:00", PUC)], "2026-12-19", "2026-12-19", c)[0];
    expect(r).toMatchObject({ dayCategory: "feriado", weekdayCategory: "sabado", holidayMinutes: 360, saturdayMinutes: 0, ordinaryMinutes: 0 });
  });

  it("28. cambio de horario desde el calendario (jornada especial 08:00–12:00)", () => {
    const c = config({ calendar: [holiday("2026-12-14", { kind: "especial", name: "Inventario", entryTime: "08:00", exitTime: "12:00", mode: "obligatoria" })] });
    const r = report([P1], [ev("p1", "ENTRADA", "2026-12-14", "08:10:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-14", "12:00:00", PUC)], "2026-12-14", "2026-12-14", c)[0];
    expect(r).toMatchObject({ dayCategory: "especial", lateMinutes: 5, mandatory: true, supplementaryMinutes: null, ordinaryMinutes: 230 });
  });

  it("29. sin efecto retroactivo: antes de la vigencia, el domingo sigue como antes (día libre, sin atraso)", () => {
    const c = config({ branchSchedules: seedBranchSchedules({ pucara: PUC, rumicucho: RUM }, "2026-12-14") });
    const before = report([P1], [ev("p1", "ENTRADA", "2026-12-13", "09:00:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-13", "12:00:00", PUC)], "2026-12-13", "2026-12-13", c)[0];
    expect(before).toMatchObject({ dayOff: true, lateMinutes: 0, jornadaSource: "legado" });
    const after = report([P1], [ev("p1", "ENTRADA", "2026-12-20", "09:00:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-20", "12:00:00", PUC)], "2026-12-20", "2026-12-20", c)[0];
    expect(after).toMatchObject({ dayOff: false, lateMinutes: 55, sundayMinutes: 180 });
  });

  it("sin configuración (antes de migrar) el resultado es idéntico al anterior", () => {
    const evs = [
      ev("p1", "ENTRADA", "2026-12-14", "07:10:00", PUC),
      ev("p1", "SALIDA_ALMUERZO", "2026-12-14", "12:00:00", PUC),
      ev("p1", "REGRESO_ALMUERZO", "2026-12-14", "13:10:00", PUC),
      ev("p1", "ENTRADA", "2026-12-19", "07:00:00", PUC),
    ];
    const pick = (rows: ReturnType<typeof report>) =>
      rows.map((r) => [r.date, r.status, r.workedMinutes, r.lateMinutes, r.lunchExcessMinutes, r.supplementaryMinutes, r.assumedExit?.toISOString() ?? null]);
    const empty = { branchSchedules: [], calendar: [], employeeDays: [] };
    const withEmpty = report([P1], evs, "2026-12-14", "2026-12-20", empty);
    const without = buildDailyReport({
      employees: [P1], events: evs, from: "2026-12-14", to: "2026-12-20", today: "2028-01-01", now: new Date("2028-01-01T12:00:00Z"),
      toleranceMinutes: 5, lunchAllowedMinutes: 60, lunchToleranceMinutes: 5, assumedExitTime: "17:00", halfDayExitTime: "13:00",
      lunchCutoffTime: "12:30", dayCloseTime: "18:30",
    });
    expect(pick(withEmpty)).toEqual(pick(without));
    // Lunes de 07:10 sin salida: se sigue asumiendo 17:00 (cálculo ordinario intacto).
    expect(without.find((r) => r.date === "2026-12-14")?.assumedExit).not.toBeNull();
  });

  it("37. nunca cuenta dos veces el mismo intervalo", () => {
    const c = config({ calendar: [holiday("2026-12-19")] });
    const evs = [
      ev("p1", "ENTRADA", "2026-12-14", "07:00:00", PUC), ev("p1", "SALIDA_ALMUERZO", "2026-12-14", "12:00:00", PUC),
      ev("p1", "REGRESO_ALMUERZO", "2026-12-14", "13:00:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-14", "17:00:00", PUC),
      ev("p1", "ENTRADA", "2026-12-19", "07:00:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-19", "13:00:00", PUC),
      ev("p1", "ENTRADA", "2026-12-20", "08:00:00", PUC), ev("p1", "SALIDA_FINAL", "2026-12-20", "12:00:00", PUC),
    ];
    const rows = report([P1], evs, "2026-12-14", "2026-12-20", c);
    for (const r of rows) {
      const buckets = [r.ordinaryMinutes, r.saturdayMinutes, r.sundayMinutes, r.holidayMinutes].filter((m) => m > 0);
      expect(buckets.length).toBeLessThanOrEqual(1);
    }
    const t = summarizeByEmployee(rows).total;
    expect([t.ordinaryMinutes, t.holidayMinutes, t.sundayMinutes, t.saturdayMinutes]).toEqual([540, 360, 240, 0]);
    expect(t.realWorkedMinutes).toBe(540 + 360 + 240);
    expect(t.supplementaryMinutes).toBe(60);
  });

  it("personal seleccionado: solo ellos pueden marcar y deben asistir", () => {
    const c = config({ calendar: [holiday("2026-12-14", { kind: "especial", name: "Inventario", mode: "seleccionado", staff: ["p1"] })] });
    expect(J(c, P1, "2026-12-14")).toMatchObject({ authorized: true, mandatory: true });
    expect(J(c, emp("p2", PUC), "2026-12-14")).toMatchObject({ authorized: false, mandatory: false });
  });

  it("una jornada especial de una sucursal no autoriza a la otra", () => {
    const c = config({ calendar: [holiday("2026-12-14", { branchId: PUC, kind: "especial", mode: "obligatoria" })] });
    expect(J(c, R1, "2026-12-14", PUC).authorized).toBe(false);
    expect(J(c, R1, "2026-12-14")).toMatchObject({ authorized: true, category: "ordinaria" });
  });
});
