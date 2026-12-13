/**
 * MOTOR CENTRAL DE JORNADAS (calendario laboral v2).
 *
 * Dice, para una fecha (hora de Ecuador), un trabajador y una sucursal, qué
 * jornada le toca: si la sucursal está abierta, si PUEDE marcar (autorización),
 * si DEBE asistir (obligación), horario, almuerzo, tolerancia y categoría de horas.
 *
 * Jerarquía (la misma que public.kiosk_day_rules en la base de datos):
 *   1. Cierre explícito en el calendario (día cerrado)
 *   2. Excepción de fecha y trabajador (personal seleccionado del calendario)
 *   3. Día del calendario (feriado, jornada especial…)
 *   4. Jornada individual recurrente (employee_day_schedules)
 *   5. Horario general de la sucursal (branch_schedules)
 * Sin configuración aplicable → "legado": exactamente el comportamiento anterior
 * (horario de la ficha del empleado). Así los días anteriores a la activación no cambian.
 *
 * Funciones PURAS: las usan el kiosco (servidor), el panel, el Excel y el modo demo.
 */
import { isoWeekday } from "@/lib/time";
import { entryTimeFor, hasLunch, worksOn, type Schedule } from "./schedule";

export const DAY_KINDS = ["normal", "feriado_nacional", "feriado_local", "especial", "cerrado"] as const;
export type DayKind = (typeof DAY_KINDS)[number];
export const ATTENDANCE_MODES = ["obligatoria", "rotativa", "seleccionado"] as const;
export type AttendanceMode = (typeof ATTENDANCE_MODES)[number];
/** Acumulador de horas al que va el día. */
export type DayCategory = "ordinaria" | "sabado" | "domingo" | "feriado" | "especial";
export type WeekdayCategory = "ordinaria" | "sabado" | "domingo";

export const DAY_KIND_LABEL: Record<DayKind, string> = {
  normal: "Normal",
  feriado_nacional: "Feriado nacional",
  feriado_local: "Feriado local",
  especial: "Jornada especial",
  cerrado: "Día cerrado",
};
export const MODE_LABEL: Record<AttendanceMode, string> = {
  obligatoria: "Obligatoria",
  rotativa: "Rotativa",
  seleccionado: "Personal seleccionado",
};
export const CATEGORY_LABEL: Record<DayCategory, string> = {
  ordinaria: "Lunes a viernes",
  sabado: "Sábado",
  domingo: "Domingo",
  feriado: "Feriado",
  especial: "Jornada especial",
};

export type BranchScheduleRow = {
  branchId: string;
  isoDow: number;
  validFrom: string;
  isOpen: boolean;
  entryTime: string | null;
  exitTime: string | null;
  lunchEnabled: boolean;
  lunchMinutes: number | null;
  mode: AttendanceMode;
};

export type CalendarEntry = {
  id: string;
  date: string;
  /** null = ambas sucursales. */
  branchId: string | null;
  name: string;
  kind: DayKind;
  entryTime: string | null;
  exitTime: string | null;
  lunchEnabled: boolean;
  lunchMinutes: number | null;
  toleranceMinutes: number | null;
  mode: AttendanceMode;
  notes: string | null;
  active: boolean;
  /** Personal seleccionado (IDs de empleado). */
  staff: string[];
};

export type EmployeeDayRow = {
  id?: string;
  employeeId: string;
  isoDow: number;
  validFrom: string;
  works: boolean;
  branchId: string | null;
  entryTime: string | null;
  exitTime: string | null;
  lunchEnabled: boolean;
  lunchMinutes: number | null;
  mandatory: boolean;
  active: boolean;
  notes?: string | null;
};

export type JornadaConfig = {
  branchSchedules: BranchScheduleRow[];
  calendar: CalendarEntry[];
  employeeDays: EmployeeDayRow[];
};

export const EMPTY_JORNADA_CONFIG: JornadaConfig = { branchSchedules: [], calendar: [], employeeDays: [] };

export type JornadaEmployee = { id: string; branchId: string; schedule: Schedule };

export type JornadaSource = "cierre" | "seleccion" | "calendario" | "individual" | "sucursal" | "legado";

export type Jornada = {
  date: string;
  isoDow: number;
  weekdayCategory: WeekdayCategory;
  /** Acumulador de horas (un feriado en sábado va a "feriado"; weekdayCategory conserva "sabado"). */
  category: DayCategory;
  kind: DayKind;
  /** Nombre del feriado / evento del calendario. */
  name: string | null;
  /** Sucursal donde corresponde (o donde marcó). */
  branchId: string;
  open: boolean;
  /** Puede marcar en esa sucursal ese día. */
  authorized: boolean;
  /** Debe asistir: si no marca es falta. */
  mandatory: boolean;
  /** Hora programada "HH:MM" o null (no le toca: "Libre"). */
  entryTime: string | null;
  exitTime: string | null;
  lunchExpected: boolean;
  lunchMinutes: number | null;
  /** Tolerancia propia del día (calendario) o null = la vigente por fecha. */
  toleranceMinutes: number | null;
  mode: AttendanceMode;
  source: JornadaSource;
  calendarId: string | null;
  /** true = sin configuración nueva aplicable: cálculo idéntico al anterior. */
  legacy: boolean;
};

export type JornadaOptions = {
  /** Salida normal con almuerzo (settings.default_exit_time, 17:00). */
  defaultExitTime: string;
  /** Salida en media jornada (settings.half_day_exit_time, 13:00). */
  halfDayExitTime: string;
  /** Sucursal donde marcó (o la del kiosco). Si no, la que le corresponde ese día. */
  branchId?: string | null;
};

const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : null);

export function weekdayCategoryOf(date: string): WeekdayCategory {
  const d = isoWeekday(date);
  return d <= 5 ? "ordinaria" : d === 6 ? "sabado" : "domingo";
}

function latest<T extends { validFrom: string }>(rows: T[], date: string): T | null {
  let best: T | null = null;
  for (const r of rows) if (r.validFrom <= date && (!best || r.validFrom > best.validFrom)) best = r;
  return best;
}

/** Día del calendario ACTIVO para esa fecha y sucursal (la fila de la sucursal gana a "ambas"). */
export function calendarFor(config: JornadaConfig, date: string, branchId: string | null): CalendarEntry | null {
  let both: CalendarEntry | null = null;
  for (const c of config.calendar) {
    if (!c.active || c.date !== date) continue;
    if (branchId && c.branchId === branchId) return c;
    if (c.branchId === null) both = c;
  }
  return both;
}

/** Jornada individual vigente del empleado para ese día de la semana. */
export function employeeDayFor(config: JornadaConfig, employeeId: string, date: string): EmployeeDayRow | null {
  const dow = isoWeekday(date);
  return latest(
    config.employeeDays.filter((d) => d.active && d.employeeId === employeeId && d.isoDow === dow),
    date,
  );
}

export function branchScheduleFor(config: JornadaConfig, branchId: string, date: string): BranchScheduleRow | null {
  const dow = isoWeekday(date);
  return latest(
    config.branchSchedules.filter((b) => b.branchId === branchId && b.isoDow === dow),
    date,
  );
}

/** Estado de la sucursal ese día (para el calendario y el kiosco). */
export function resolveBranchDay(config: JornadaConfig, branchId: string, date: string) {
  const cal = calendarFor(config, date, branchId);
  const bs = branchScheduleFor(config, branchId, date);
  if (cal) {
    return {
      open: cal.kind !== "cerrado",
      kind: cal.kind,
      name: cal.name,
      entryTime: hhmm(cal.entryTime),
      exitTime: hhmm(cal.exitTime),
      lunchEnabled: cal.lunchEnabled,
      mode: cal.mode,
      calendar: cal,
      schedule: bs,
    };
  }
  return {
    open: bs ? bs.isOpen : true,
    kind: "normal" as DayKind,
    name: null,
    entryTime: hhmm(bs?.entryTime),
    exitTime: hhmm(bs?.exitTime),
    lunchEnabled: bs?.lunchEnabled ?? true,
    mode: bs?.mode ?? ("obligatoria" as AttendanceMode),
    calendar: null,
    schedule: bs,
  };
}

function categoryFor(kind: DayKind, weekday: WeekdayCategory): DayCategory {
  if (kind === "feriado_nacional" || kind === "feriado_local") return "feriado";
  if (kind === "especial") return "especial";
  return weekday;
}

/**
 * Jornada de un empleado en una fecha. `opts.branchId` = sucursal donde marcó (o la
 * del kiosco); sin ella se usa la que le corresponde ese día (jornada individual o su sucursal).
 */
export function resolveJornada(config: JornadaConfig, emp: JornadaEmployee, date: string, opts: JornadaOptions): Jornada {
  const isoDow = isoWeekday(date);
  const weekdayCategory = weekdayCategoryOf(date);
  const ind = employeeDayFor(config, emp.id, date);
  const branchId = opts.branchId ?? (ind?.works && ind.branchId ? ind.branchId : emp.branchId);
  const home = branchId === emp.branchId;
  const works = worksOn(emp.schedule, date);
  const legacyLunch = hasLunch(emp.schedule, date);

  const base = {
    date,
    isoDow,
    weekdayCategory,
    branchId,
    toleranceMinutes: null as number | null,
    calendarId: null as string | null,
    name: null as string | null,
  };
  const legacy: Jornada = {
    ...base,
    category: weekdayCategory,
    kind: "normal",
    open: true,
    authorized: true,
    mandatory: works,
    entryTime: works ? entryTimeFor(emp.schedule, date) : null,
    exitTime: works ? (legacyLunch ? hhmm(opts.defaultExitTime) : hhmm(opts.halfDayExitTime)) : null,
    lunchExpected: legacyLunch,
    lunchMinutes: null,
    mode: "obligatoria",
    source: "legado",
    legacy: true,
  };
  const closed = (source: JornadaSource, kind: DayKind, cal: CalendarEntry | null): Jornada => ({
    ...base,
    category: weekdayCategory,
    kind,
    name: cal?.name ?? null,
    calendarId: cal?.id ?? null,
    open: false,
    authorized: false,
    mandatory: false,
    entryTime: null,
    exitTime: null,
    lunchExpected: false,
    lunchMinutes: null,
    mode: cal?.mode ?? "rotativa",
    source,
    legacy: false,
  });
  const unauthorized = (source: JornadaSource): Jornada => ({
    ...legacy,
    authorized: false,
    mandatory: false,
    entryTime: null,
    exitTime: null,
    source,
    legacy: false,
  });

  // 1-3) Calendario
  const cal = calendarFor(config, date, branchId);
  if (cal) {
    if (cal.kind === "cerrado") return closed("cierre", "cerrado", cal);
    const selected = cal.staff.includes(emp.id);
    const indHere = Boolean(ind?.works && ind.branchId === branchId);
    let authorized: boolean;
    let mandatory: boolean;
    if (cal.mode === "seleccionado") {
      authorized = selected;
      mandatory = selected;
    } else {
      authorized = home || selected || indHere;
      // Obligatoria: quienes normalmente trabajan ese día en esa sucursal.
      const normallyHere = ind ? indHere && ind.mandatory : home && works;
      mandatory = authorized && cal.mode === "obligatoria" && (selected || normallyHere);
    }
    if (!authorized) return unauthorized(cal.mode === "seleccionado" ? "seleccion" : "calendario");
    return {
      ...base,
      category: categoryFor(cal.kind, weekdayCategory),
      kind: cal.kind,
      name: cal.name,
      calendarId: cal.id,
      open: true,
      authorized,
      mandatory,
      entryTime: hhmm(cal.entryTime),
      exitTime: hhmm(cal.exitTime),
      lunchExpected: cal.lunchEnabled,
      lunchMinutes: cal.lunchEnabled ? cal.lunchMinutes : null,
      toleranceMinutes: cal.toleranceMinutes,
      mode: cal.mode,
      source: selected ? "seleccion" : "calendario",
      legacy: false,
    };
  }

  // 4) Jornada individual
  if (ind) {
    // Una jornada individual sí puede abrir un día que la sucursal tiene cerrado en general (4 > 5).
    if (ind.works && ind.branchId === branchId) {
      return {
        ...base,
        category: weekdayCategory,
        kind: "normal",
        open: true,
        authorized: true,
        mandatory: ind.mandatory,
        entryTime: hhmm(ind.entryTime),
        exitTime: hhmm(ind.exitTime),
        lunchExpected: ind.lunchEnabled,
        lunchMinutes: ind.lunchEnabled ? ind.lunchMinutes : null,
        mode: ind.mandatory ? "obligatoria" : "rotativa",
        source: "individual",
        legacy: false,
      };
    }
    if (!ind.works && home) {
      // Día que NO trabaja: puede marcar en su sucursal (como antes), sin falta ni atraso.
      const bs = branchScheduleFor(config, branchId, date);
      if (bs && !bs.isOpen) return closed("sucursal", "cerrado", null);
      return {
        ...legacy,
        mandatory: false,
        entryTime: null,
        exitTime: null,
        lunchExpected: bs ? bs.lunchEnabled && legacyLunch : legacyLunch,
        source: "individual",
        legacy: false,
      };
    }
  }
  if (!home) return unauthorized("sucursal");

  // 5) Horario general de la sucursal
  const bs = branchScheduleFor(config, branchId, date);
  if (!bs) return legacy;
  if (!bs.isOpen) return closed("sucursal", "cerrado", null);
  const lunchExpected = legacyLunch && bs.lunchEnabled;
  return {
    ...base,
    category: weekdayCategory,
    kind: "normal",
    open: true,
    authorized: true,
    mandatory: works && bs.mode === "obligatoria",
    // Sus días de siempre conservan su hora de entrada individual; los demás, la de la sucursal.
    entryTime: works ? entryTimeFor(emp.schedule, date) : hhmm(bs.entryTime),
    exitTime: works ? (lunchExpected ? hhmm(opts.defaultExitTime) : hhmm(opts.halfDayExitTime)) : hhmm(bs.exitTime),
    lunchExpected,
    lunchMinutes: null,
    mode: bs.mode,
    source: "sucursal",
    legacy: false,
  };
}

/**
 * Empleados de OTRAS sucursales autorizados a marcar hoy en esta sucursal por su
 * jornada individual o por el personal seleccionado del calendario (para el reconocimiento).
 */
export function extraEmployeesForBranch(config: JornadaConfig, branchId: string, date: string): string[] {
  const dow = isoWeekday(date);
  const ids = new Set<string>();
  const byEmployee = new Map<string, EmployeeDayRow[]>();
  for (const d of config.employeeDays) {
    if (!d.active || d.isoDow !== dow) continue;
    byEmployee.set(d.employeeId, [...(byEmployee.get(d.employeeId) ?? []), d]);
  }
  for (const [id, rows] of byEmployee) {
    const cur = latest(rows, date);
    if (cur?.works && cur.branchId === branchId) ids.add(id);
  }
  const cal = calendarFor(config, date, branchId);
  if (cal?.kind === "cerrado") return [];
  for (const id of cal?.staff ?? []) ids.add(id);
  return [...ids];
}
