/**
 * Datos SIMULADOS del modo demostración. Nada de esto existe en la base de datos:
 * personas, marcaciones y sucursales son ficticias y se generan de forma
 * determinista (misma fecha → mismos datos) para poder probar el calendario
 * laboral, los filtros y el Excel sin tocar información real.
 */
import { buildDailyReport, type ReportEmployee, type ReportEvent, type ReportObservation } from "@/lib/attendance/calc";
import type { ReportFilters } from "@/lib/attendance/filters";
import { resolveJornada, type CalendarEntry, type JornadaConfig } from "@/lib/attendance/jornada";
import { seedBranchSchedules, seedCalendar, weekendWorkerDays } from "@/lib/attendance/jornada-seed";
import type { ReportData } from "@/lib/attendance/report-data";
import { applyReportFilters, reportTotals } from "@/lib/attendance/report-filter";
import { scheduleFromRow } from "@/lib/attendance/schedule";
import { addDays, dateRange, todayInTz, zonedToUtc } from "@/lib/time";

export const DEMO_PUCARA = "d0000000-0000-4000-8000-0000000000b1";
export const DEMO_RUMICUCHO = "d0000000-0000-4000-8000-0000000000b2";
const VALID_FROM = "2026-01-01";

export const DEMO_BRANCHES = [
  { id: DEMO_PUCARA, name: "Pucará" },
  { id: DEMO_RUMICUCHO, name: "Rumicucho" },
];

const e = (n: number) => `d0000000-0000-4000-8000-0000000000a${n}`;
export const DEMO_WEEKEND_WORKER = e(6);

const base = { cedula: "0000000000", position: "Vendedor (simulado)", entry_time: "07:00", active: true, created_at: "2026-01-01T12:00:00Z" };
export const DEMO_EMPLOYEES: ReportEmployee[] = [
  { ...base, id: e(1), full_name: "Ana Simulada Pérez", branch_id: DEMO_PUCARA, work_days: [1, 2, 3, 4, 5, 6], entry_times: {}, no_lunch_days: [6] },
  // Horario especial existente: los lunes entra 07:30.
  { ...base, id: e(2), full_name: "Luis Simulado Tamayo", branch_id: DEMO_PUCARA, work_days: [1, 2, 3, 4, 5, 6], entry_times: { "1": "07:30" }, no_lunch_days: [6] },
  // Horario especial existente: los miércoles media jornada (sin almuerzo).
  { ...base, id: e(3), full_name: "María Simulada Ortiz", branch_id: DEMO_PUCARA, work_days: [1, 2, 3, 4, 5, 6], entry_times: {}, no_lunch_days: [3, 6] },
  { ...base, id: e(4), full_name: "Carla Simulada Vega", branch_id: DEMO_RUMICUCHO, work_days: [1, 2, 3, 4, 5, 6], entry_times: {}, no_lunch_days: [6] },
  { ...base, id: e(5), full_name: "Mario Simulado Ruiz", branch_id: DEMO_RUMICUCHO, work_days: [1, 2, 3, 4, 5, 6], entry_times: {}, no_lunch_days: [6] },
  // Jornada individual tipo «Juan Carlos Jerez»: sábado Rumicucho, domingo Pucará.
  { ...base, id: DEMO_WEEKEND_WORKER, full_name: "Juan Carlos (simulado)", branch_id: DEMO_RUMICUCHO, work_days: [6], entry_times: {}, no_lunch_days: [6] },
];

/** Días extra SOLO de la demostración (feriados reales de 2026 y una jornada especial ficticia). */
const DEMO_EXTRA: CalendarEntry[] = [
  demoHoliday("2026-11-02", "Día de los Difuntos"),
  demoHoliday("2026-11-03", "Independencia de Cuenca"),
  {
    id: "demo-2026-12-24",
    date: "2026-12-24",
    branchId: DEMO_PUCARA,
    name: "Inventario (simulado)",
    kind: "especial",
    entryTime: "07:00",
    exitTime: "12:00",
    lunchEnabled: false,
    lunchMinutes: null,
    toleranceMinutes: 0,
    mode: "obligatoria",
    notes: "Jornada especial ficticia para probar la demostración.",
    active: true,
    staff: [],
  },
];

function demoHoliday(date: string, name: string): CalendarEntry {
  return {
    id: `demo-${date}`,
    date,
    branchId: null,
    name,
    kind: "feriado_nacional",
    entryTime: "07:00",
    exitTime: "13:00",
    lunchEnabled: false,
    lunchMinutes: null,
    toleranceMinutes: 5,
    mode: "rotativa",
    notes: "Feriado nacional 2026 (cargado solo en la demostración).",
    active: true,
    staff: [],
  };
}

/** Calendario de la demo: precarga real + extras + cambios hechos en la demo (cookie). */
export function demoCalendar(overrides: CalendarEntry[] = []): CalendarEntry[] {
  const base = [...seedCalendar(), ...DEMO_EXTRA];
  const byId = new Map(base.map((c) => [c.id, c]));
  for (const o of overrides) byId.set(o.id, o);
  return [...byId.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function demoConfig(overrides: CalendarEntry[] = []): JornadaConfig {
  return {
    branchSchedules: seedBranchSchedules({ pucara: DEMO_PUCARA, rumicucho: DEMO_RUMICUCHO }, VALID_FROM),
    calendar: demoCalendar(overrides),
    employeeDays: weekendWorkerDays(DEMO_WEEKEND_WORKER, DEMO_RUMICUCHO, DEMO_PUCARA, VALID_FROM),
  };
}

/** Generador pseudoaleatorio determinista (mulberry32 sobre un hash del texto). */
function rng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clock = (base: string, deltaMin: number, sec = 0) => {
  const [h, m] = base.split(":").map(Number);
  const t = h * 60 + m + deltaMin;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
};
const between = (r: () => number, a: number, b: number) => a + Math.floor(r() * (b - a + 1));

/** Marcaciones simuladas (nunca posteriores a `now`). */
export function demoEvents(config: JornadaConfig, from: string, to: string, now: Date): ReportEvent[] {
  const out: ReportEvent[] = [];
  const pucaraStaff = DEMO_EMPLOYEES.filter((x) => x.branch_id === DEMO_PUCARA).map((x) => x.id);
  for (const date of dateRange(from, to)) {
    const week = Math.floor((Date.parse(`${date}T12:00:00Z`) - Date.parse("2026-01-04T12:00:00Z")) / (7 * 86400000));
    for (const emp of DEMO_EMPLOYEES) {
      const j = resolveJornada(config, { id: emp.id, branchId: emp.branch_id, schedule: scheduleFromRow(emp) }, date, {
        defaultExitTime: "17:00",
        halfDayExitTime: "13:00",
      });
      if (!j.open || !j.authorized || !j.entryTime || !j.exitTime) continue;
      const r = rng(`${emp.id}|${date}`);
      let attend: boolean;
      if (j.mandatory) attend = r() > 0.04;
      else if (j.category === "domingo") attend = pucaraStaff[((week % pucaraStaff.length) + pucaraStaff.length) % pucaraStaff.length] === emp.id;
      else attend = r() < 0.5;
      if (!attend) continue;

      const late = r() < 0.18;
      const entryDelta = late ? between(r, 6, 25) : between(r, -10, 5);
      const marks: [ReportEvent["event_type"], string][] = [["ENTRADA", clock(j.entryTime, entryDelta, between(r, 0, 59))]];
      if (j.lunchExpected) {
        const out1 = between(r, 0, 50);
        const dur = r() < 0.12 ? between(r, 68, 85) : between(r, 52, 63);
        marks.push(["SALIDA_ALMUERZO", clock("12:00", out1)], ["REGRESO_ALMUERZO", clock("12:00", out1 + dur)]);
      }
      const missingExit = r() < 0.05;
      const early = r() < 0.07;
      if (!missingExit) marks.push(["SALIDA_FINAL", clock(j.exitTime, early ? -between(r, 15, 50) : between(r, 0, 12))]);

      for (const [type, time] of marks) {
        const at = zonedToUtc(date, time);
        if (at > now) break;
        out.push({ employee_id: emp.id, event_type: type, occurred_at: at.toISOString(), work_date: date, branch_id: j.branchId });
      }
    }
  }
  return out;
}

const DEMO_NOTES: ReportObservation[] = [
  { employee_id: e(1), work_date: "2026-12-02", note: "Cita médica (dato simulado)." },
  { employee_id: e(4), work_date: "2026-12-05", note: "=Texto que parece fórmula (simulado): se exporta como texto." },
];

/** Reporte de la demo con EXACTAMENTE la misma tubería que el panel real. */
export function buildDemoReport(filters: ReportFilters, overrides: CalendarEntry[] = [], now: Date = new Date()): ReportData {
  const config = demoConfig(overrides);
  const today = todayInTz(now);
  const allRows = buildDailyReport({
    employees: DEMO_EMPLOYEES,
    events: demoEvents(config, addDays(filters.from, 0), filters.to, now),
    observations: DEMO_NOTES,
    from: filters.from,
    to: filters.to,
    today,
    now,
    toleranceMinutes: 5,
    lunchAllowedMinutes: 60,
    lunchToleranceMinutes: 5,
    assumedExitTime: "17:00",
    halfDayExitTime: "13:00",
    lunchCutoffTime: "12:30",
    dayCloseTime: "18:30",
    jornadaConfig: config,
  });
  const rows = applyReportFilters(allRows, filters);
  return {
    rows,
    branches: DEMO_BRANCHES,
    employees: DEMO_EMPLOYEES.map((x) => ({ id: x.id, full_name: x.full_name, branch_id: x.branch_id, active: true })),
    branchName: new Map(DEMO_BRANCHES.map((b) => [b.id, b.name])),
    settings: {
      entry_tolerance_minutes: 5,
      lunch_allowed_minutes: 60,
      lunch_tolerance_minutes: 5,
      default_exit_time: "17:00:00",
      half_day_exit_time: "13:00:00",
      no_lunch_after_time: "12:30:00",
      day_close_time: "18:30:00",
    },
    tolerancePeriods: [],
    totals: reportTotals(rows),
    jornadaConfig: config,
    calendarAvailable: true,
  };
}
