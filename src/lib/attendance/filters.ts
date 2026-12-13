import { addDays, isValidDateStr, todayInTz } from "@/lib/time";

export type ReportFilters = {
  from: string;
  to: string;
  branchId: string | null;
  employeeId: string | null;
  onlyIssues: boolean;
  /** Tipo de jornada (calendario laboral v2). */
  dayType: DayTypeFilter;
  /** Estado: incompletas, atrasos o ausencias. */
  state: StateFilter;
};

export const DAY_TYPE_FILTERS = ["todas", "ordinaria", "sabado", "domingo", "feriado", "especial"] as const;
export type DayTypeFilter = (typeof DAY_TYPE_FILTERS)[number];
export const DAY_TYPE_FILTER_LABEL: Record<DayTypeFilter, string> = {
  todas: "Todas las jornadas",
  ordinaria: "Lunes a viernes",
  sabado: "Sábados",
  domingo: "Domingos",
  feriado: "Feriados",
  especial: "Jornadas especiales",
};
export const STATE_FILTERS = ["todos", "incompletas", "atrasos", "ausencias"] as const;
export type StateFilter = (typeof STATE_FILTERS)[number];
export const STATE_FILTER_LABEL: Record<StateFilter, string> = {
  todos: "Todos los estados",
  incompletas: "Jornadas incompletas",
  atrasos: "Con atraso",
  ausencias: "Ausencias",
};

export const MAX_RANGE_DAYS = 93;
/** El Excel admite un año completo (selector "Año"). */
export const MAX_EXPORT_DAYS = 366;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = Record<string, string | string[] | undefined> | URLSearchParams;

function get(p: Params, key: string): string | undefined {
  if (p instanceof URLSearchParams) return p.get(key) ?? undefined;
  const v = p[key];
  return typeof v === "string" ? v : undefined;
}

/**
 * Filtros del reporte desde la URL (validados; valores inválidos → por defecto).
 * Por defecto se ve SOLO el día de hoy; para más días se usa el filtro.
 */
export function parseReportFilters(p: Params, now: Date = new Date(), opts: { maxDays?: number } = {}): ReportFilters {
  const maxDays = opts.maxDays ?? MAX_RANGE_DAYS;
  const today = todayInTz(now);
  let to = get(p, "hasta") ?? today;
  if (!isValidDateStr(to)) to = today;
  let from = get(p, "desde") ?? to;
  if (!isValidDateStr(from)) from = to;
  // Selectores "Mes" (2026-12) y "Año" (2027): tienen prioridad sobre el rango.
  const month = get(p, "mes");
  const year = get(p, "anio");
  if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    from = `${month}-01`;
    to = addDays(`${monthAfter(month)}-01`, -1);
  } else if (year && /^20\d{2}$/.test(year)) {
    from = `${year}-01-01`;
    to = `${year}-12-31`;
  }
  if (from > to) [from, to] = [to, from];
  if (addDays(from, maxDays - 1) < to) from = addDays(to, -(maxDays - 1));

  const branch = get(p, "sucursal");
  const employee = get(p, "empleado");
  return {
    from,
    to,
    branchId: branch && UUID.test(branch) ? branch : null,
    employeeId: employee && UUID.test(employee) ? employee : null,
    onlyIssues: get(p, "novedades") === "1",
    dayType: (DAY_TYPE_FILTERS as readonly string[]).includes(get(p, "jornada") ?? "") ? (get(p, "jornada") as DayTypeFilter) : "todas",
    state: (STATE_FILTERS as readonly string[]).includes(get(p, "estado") ?? "") ? (get(p, "estado") as StateFilter) : "todos",
  };
}

function monthAfter(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** "Este mes": del día 1 del mes actual hasta hoy. */
export function thisMonthRange(today: string): { from: string; to: string } {
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

/** "Mes pasado": el mes anterior completo (del 1 al último día). */
export function lastMonthRange(today: string): { from: string; to: string } {
  const lastDay = addDays(`${today.slice(0, 7)}-01`, -1);
  return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
}

export function filtersToQuery(f: ReportFilters): string {
  const q = new URLSearchParams({ desde: f.from, hasta: f.to });
  if (f.branchId) q.set("sucursal", f.branchId);
  if (f.employeeId) q.set("empleado", f.employeeId);
  if (f.onlyIssues) q.set("novedades", "1");
  if (f.dayType && f.dayType !== "todas") q.set("jornada", f.dayType);
  if (f.state && f.state !== "todos") q.set("estado", f.state);
  return q.toString();
}
