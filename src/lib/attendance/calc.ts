/**
 * Reglas de negocio de asistencia (funciones puras, con pruebas unitarias).
 *
 *  Atraso          = entrada real − horario del empleado − tolerancia   (mín. 0)
 *  Almuerzo        = regreso − salida a almuerzo
 *  Exceso almuerzo = almuerzo − permitido − tolerancia de almuerzo     (mín. 0)
 *                    (60 + 10: volver a 1 h 10 no cuenta; a 1 h 12 son 2 min)
 *  Horas trabajadas= (salida final − entrada) − almuerzo   ← horas REALES (lo que se paga)
 *  Minutos perdidos= atraso + exceso de almuerzo (informativo: ya están fuera
 *                    de las horas reales, NO se restan otra vez)
 *
 * Días sin almuerzo (media jornada, ej. sábado): con Entrar + Salir el día está
 * completo y Horas trabajadas = salida − entrada (no se descuenta almuerzo).
 *
 * No marcó bien (día ya terminado, con Entrar marcado):
 *  - sin "Salir" → se cuenta hasta la hora de salida asumida (17:00 en Configuración);
 *  - sin almuerzo marcado (o a medias) → se descuenta el almuerzo permitido (1 h);
 *  - salió al almuerzo y no marcó nada más → solo trabajó hasta la salida al
 *    almuerzo (se suman solo esos minutos, son reales: no se asume nada).
 * El día sigue "Incompleto" (se ve que no marcó) y esas horas se suman aparte como
 * "horas asumidas", para poder decidir si se pagan. Si marca, vale la hora real.
 * En media jornada (día sin almuerzo, ej. sábado de 7:00 a 13:00) la salida
 * asumida es la de media jornada (13:00, Configuración), no la de las 17:00.
 *
 * Cierre del día (18:30, Configuración): desde esa hora el día de HOY se calcula
 * como terminado (deja de estar "En curso" y se aplican las reglas de arriba).
 *
 * Salió antes del almuerzo (marcó Salir antes de las 12:30 sin salir a almorzar):
 * día completo y sin descontar almuerzo.
 *
 * Entró después del almuerzo (desde las 12:30, Configuración): ya viene almorzado,
 * así que ese día no se pide ni se descuenta almuerzo (Entrar + Salir = completo).
 *
 * Permisos (registrados por el empleado en el kiosco):
 *  - Todo el día: el día cuenta como "Permiso" (sin atraso ni "Incompleto").
 *  - Por horas: si el permiso empieza antes de la hora de entrada (+ tolerancia),
 *    la entrada esperada pasa a ser el FIN del permiso (no cuenta como atraso).
 *
 * Horario por empleado (ver schedule.ts): solo aparecen sus días de trabajo.
 * Si marca en un día libre, la fila sale como "Día libre" y sin atraso.
 *
 * Horas suplementarias (lunes a viernes) = tiempo contable − 8 h, sin pasar de
 * la salida normal: nada suma, solo resta (ver computeSupplementary).
 * Tolerancias con fecha de vigencia (tolerance.ts).
 *
 * Todos los minutos son minutos COMPLETOS (se truncan los segundos).
 * Las fechas de calendario están en America/Guayaquil.
 */
import { dateInTz, dateRange, isoWeekday, minutesBetween, zonedToUtc } from "@/lib/time";
import type { AttendanceEventType } from "./events";
import type { DayPermission } from "./permissions";
import { entryTimeFor, hasLunch, scheduleFromRow, worksOn } from "./schedule";
import { toleranceFor, type TolerancePeriod } from "./tolerance";
import {
  EMPTY_JORNADA_CONFIG,
  resolveJornada,
  type AttendanceMode,
  type DayCategory,
  type DayKind,
  type JornadaConfig,
  type JornadaSource,
  type WeekdayCategory,
} from "./jornada";

export type DayRules = {
  entryTime: string; // "08:00" o "08:00:00"
  toleranceMinutes: number;
  lunchAllowedMinutes: number;
  /** Gracia del almuerzo: el exceso empieza después de permitido + tolerancia. */
  lunchToleranceMinutes?: number;
  /** Si olvidó marcar "Salir" (día ya terminado), sus horas se cuentan hasta esta hora. */
  assumedExitTime?: string | null;
  /** Igual, pero en media jornada (día sin almuerzo, ej. sábado): "13:00". */
  halfDayExitTime?: string | null;
  /** false = día sin almuerzo (media jornada): basta Entrar + Salir. Por defecto true. */
  lunchExpected?: boolean;
  /** Si entra desde esta hora ("12:30"), ya viene almorzado: no se pide ni descuenta almuerzo. */
  lunchCutoffTime?: string | null;
  /** Desde esta hora ("18:30") el día de hoy se calcula como terminado. */
  dayCloseTime?: string | null;
};

export type DayStatus = "completo" | "incompleto" | "sin_marcaciones" | "en_curso" | "permiso" | "libre";

export type DaySummary = {
  date: string;
  entrada: Date | null;
  salidaAlmuerzo: Date | null;
  regresoAlmuerzo: Date | null;
  salidaFinal: Date | null;
  /** Duración del almuerzo (o minutos fuera si el almuerzo sigue en curso hoy). */
  lunchMinutes: number | null;
  lunchOngoing: boolean;
  lunchExcessMinutes: number;
  lateMinutes: number;
  workedMinutes: number | null;
  /** Olvidó marcar "Salir": hora que se usó para las horas trabajadas (o null). */
  assumedExit: Date | null;
  /** No marcó el almuerzo (o lo marcó a medias): se descontó el almuerzo permitido. */
  assumedLunch: boolean;
  /** Salió al almuerzo y no volvió a marcar: horas solo hasta la salida al almuerzo. */
  leftAtLunch: boolean;
  /** Entró desde la hora de corte (12:30): ya venía almorzado, no se descuenta almuerzo. */
  arrivedAfterLunch: boolean;
  /** false = día sin almuerzo (media jornada). */
  lunchExpected: boolean;
  status: DayStatus;
  missing: AttendanceEventType[];
  /** Fila en rojo: atraso o exceso de almuerzo. */
  flagged: boolean;
  /** Permiso registrado ese día (o null). */
  permission: DayPermission | null;
};

export function computeLateMinutes(
  entrada: Date,
  date: string,
  rules: DayRules,
  permission: DayPermission | null = null,
): number {
  if (permission?.kind === "dia_completo") return 0;
  let expected = zonedToUtc(date, rules.entryTime);
  if (permission?.kind === "horas" && permission.startTime && permission.hours) {
    const start = zonedToUtc(date, permission.startTime);
    const end = new Date(start.getTime() + Math.round(permission.hours * 60) * 60000);
    // El permiso cubre el inicio de la jornada: se espera la llegada al terminar el permiso.
    if (start.getTime() <= expected.getTime() + rules.toleranceMinutes * 60000 && end > expected) {
      expected = end;
    }
  }
  return Math.max(0, minutesBetween(expected, entrada) - rules.toleranceMinutes);
}

export function computeLunch(
  salida: Date,
  regreso: Date,
  allowedMinutes: number,
  toleranceMinutes = 0,
): { minutes: number; excess: number } {
  const minutes = Math.max(0, minutesBetween(salida, regreso));
  return { minutes, excess: Math.max(0, minutes - allowedMinutes - toleranceMinutes) };
}

export function summarizeDay(
  date: string,
  events: Partial<Record<AttendanceEventType, Date>>,
  rules: DayRules,
  opts: { today: string; now: Date },
  permission: DayPermission | null = null,
): DaySummary {
  const entrada = events.ENTRADA ?? null;
  const salidaAlmuerzo = events.SALIDA_ALMUERZO ?? null;
  const regresoAlmuerzo = events.REGRESO_ALMUERZO ?? null;
  const salidaFinal = events.SALIDA_FINAL ?? null;
  const isToday = date === opts.today;
  // Día terminado: ya pasó, o es hoy y ya es la hora de cierre (18:30).
  const dayOver =
    date < opts.today || (isToday && Boolean(rules.dayCloseTime) && opts.now >= zonedToUtc(date, rules.dayCloseTime!));

  const lateMinutes = entrada ? computeLateMinutes(entrada, date, rules, permission) : 0;

  let lunchMinutes: number | null = null;
  let lunchExcessMinutes = 0;
  let lunchOngoing = false;
  if (salidaAlmuerzo && regresoAlmuerzo) {
    const l = computeLunch(salidaAlmuerzo, regresoAlmuerzo, rules.lunchAllowedMinutes, rules.lunchToleranceMinutes);
    lunchMinutes = l.minutes;
    lunchExcessMinutes = l.excess;
  } else if (salidaAlmuerzo && !regresoAlmuerzo && isToday && !dayOver && !salidaFinal) {
    // Almuerzo en curso: se muestra cuánto lleva fuera (y el exceso en vivo).
    lunchOngoing = true;
    const l = computeLunch(salidaAlmuerzo, opts.now, rules.lunchAllowedMinutes, rules.lunchToleranceMinutes);
    lunchMinutes = l.minutes;
    lunchExcessMinutes = l.excess;
  }

  const lunchExpected = rules.lunchExpected !== false;
  // Entró desde la hora de corte (ej. 12:30) sin marcar almuerzo: ya venía almorzado.
  const arrivedAfterLunch = Boolean(
    entrada && rules.lunchCutoffTime && !salidaAlmuerzo && !regresoAlmuerzo && entrada >= zonedToUtc(date, rules.lunchCutoffTime),
  );
  // Marcó Salir antes de la hora de corte sin salir al almuerzo: se fue antes del
  // almuerzo (en el kiosco, tras Entrar se puede elegir Salir "si no va a almorzar").
  const leftBeforeLunch = Boolean(
    entrada && salidaFinal && rules.lunchCutoffTime && !salidaAlmuerzo && !regresoAlmuerzo &&
      salidaFinal < zonedToUtc(date, rules.lunchCutoffTime),
  );
  // Sin almuerzo ese día (media jornada, entró ya almorzado o se fue antes del
  // almuerzo): basta Entrar + Salir y no se descuenta almuerzo.
  const noLunchDay = (!lunchExpected || arrivedAfterLunch || leftBeforeLunch) && !salidaAlmuerzo && !regresoAlmuerzo;

  let workedMinutes: number | null = null;
  let assumedExit: Date | null = null;
  let assumedLunch = false;
  let leftAtLunch = false;
  if (entrada && salidaAlmuerzo && !regresoAlmuerzo && !salidaFinal && dayOver) {
    // Salió al almuerzo y no volvió a marcar: solo trabajó hasta el almuerzo.
    workedMinutes = Math.max(0, minutesBetween(entrada, salidaAlmuerzo));
    leftAtLunch = true;
  } else if (entrada) {
    // Almuerzo que se descuenta: el real; ninguno en media jornada; o, si no lo
    // marcó (o lo marcó a medias) en un día ya terminado, el permitido (1 h).
    let lunch: number | null = null;
    if (salidaAlmuerzo && regresoAlmuerzo) lunch = lunchMinutes;
    else if (noLunchDay) lunch = 0;
    else if (lunchExpected && dayOver) {
      lunch = rules.lunchAllowedMinutes;
      assumedLunch = true;
    }

    let exit = salidaFinal;
    // Olvidó marcar "Salir": jornada con almuerzo → 17:00; media jornada (día
    // sin almuerzo del empleado, ej. sábado de 7 a 13) → 13:00.
    const exitTime = lunchExpected ? rules.assumedExitTime : rules.halfDayExitTime;
    if (!exit && dayOver && exitTime) {
      const candidate = zonedToUtc(date, exitTime);
      const lastMark = [entrada, salidaAlmuerzo, regresoAlmuerzo].reduce<Date>((a, b) => (b && b > a ? b : a), entrada);
      if (candidate > lastMark) exit = assumedExit = candidate;
    }

    if (exit && lunch !== null) {
      workedMinutes = Math.max(0, minutesBetween(entrada, exit) - lunch);
    } else {
      // No se pudo calcular: no queda nada asumido.
      assumedExit = null;
      assumedLunch = false;
    }
  }

  const present = [entrada, salidaAlmuerzo, regresoAlmuerzo, salidaFinal];
  const order: AttendanceEventType[] = ["ENTRADA", "SALIDA_ALMUERZO", "REGRESO_ALMUERZO", "SALIDA_FINAL"];
  const missing = order.filter(
    (type, i) => !present[i] && !(noLunchDay && (type === "SALIDA_ALMUERZO" || type === "REGRESO_ALMUERZO")),
  );
  const count = present.filter(Boolean).length;

  let status: DayStatus;
  if (permission?.kind === "dia_completo" && count === 0) status = "permiso";
  else if (count === 0) status = "sin_marcaciones";
  else if (missing.length === 0) status = "completo";
  else status = dayOver ? "incompleto" : "en_curso";

  return {
    date,
    entrada,
    salidaAlmuerzo,
    regresoAlmuerzo,
    salidaFinal,
    lunchMinutes,
    lunchOngoing,
    lunchExcessMinutes,
    lateMinutes,
    workedMinutes,
    assumedExit,
    assumedLunch,
    leftAtLunch,
    arrivedAfterLunch,
    lunchExpected,
    status,
    missing,
    flagged: lateMinutes > 0 || lunchExcessMinutes > 0,
    permission,
  };
}

// ---------------------------------------------------------------------------
// Horas suplementarias (lunes a viernes)
// ---------------------------------------------------------------------------
/** Jornada legal diaria en Ecuador (Código del Trabajo): 8 horas. */
export const LEGAL_DAILY_MINUTES = 480;

/**
 * HORAS SUPLEMENTARIAS del día (solo lunes a viernes) = tiempo contable − 8 h.
 * NADA suma: el máximo es lo que da su horario (7:00 a 17:00 con 1 h de
 * almuerzo = +1 h; quien entra 7:30 = +30 min) y desde ahí solo se resta.
 *  - Entrada: cuenta desde su hora de entrada. Llegar antes NO suma; dentro de
 *    la tolerancia no resta; pasado ese margen resta el atraso (7:06 con 5 min
 *    de tolerancia = 1 min).
 *  - Almuerzo: cuenta el permitido (1 h) + el exceso que pase la tolerancia
 *    (1 h 05 no resta; 1 h 06 resta 1 min; volver antes NO suma). Sin almuerzo
 *    marcado: 1 h asumida; media jornada / entró ya almorzado / se fue antes
 *    del almuerzo: 0.
 *  - Salida: la real (o la asumida si olvidó marcar), pero solo hasta la salida
 *    normal (17:00; media jornada 13:00): quedarse más tarde NO suma; irse
 *    antes resta. Si salió al almuerzo y no volvió: hasta el almuerzo.
 *  - Permiso por horas: el tiempo de permiso dentro de la jornada resta.
 * Negativo = el empleado debe ese tiempo. Sábado y domingo (horas extra, aparte),
 * faltas y días sin horas calculables → null.
 */
export function computeSupplementary(date: string, s: DaySummary, rules: DayRules): number | null {
  if (isoWeekday(date) > 5) return null;
  if (!s.entrada || s.workedMinutes === null) return null;
  let exit = s.leftAtLunch ? s.salidaAlmuerzo : (s.salidaFinal ?? s.assumedExit);
  if (!exit) return null;
  // Quedarse después de la salida normal no suma: se cuenta solo hasta esa hora.
  const normalExitTime = s.lunchExpected ? rules.assumedExitTime : rules.halfDayExitTime;
  if (normalExitTime) {
    const normalExit = zonedToUtc(date, normalExitTime);
    if (exit > normalExit) exit = normalExit;
  }

  const scheduled = zonedToUtc(date, rules.entryTime);
  const late = Math.max(0, minutesBetween(scheduled, s.entrada) - rules.toleranceMinutes);
  const start = new Date(scheduled.getTime() + late * 60000);

  let lunch = 0;
  if (s.leftAtLunch) lunch = 0;
  else if (s.salidaAlmuerzo && s.regresoAlmuerzo) lunch = rules.lunchAllowedMinutes + s.lunchExcessMinutes;
  else if (s.assumedLunch) lunch = rules.lunchAllowedMinutes;

  // Nunca negativo por sí solo (ej. entró después de la salida normal).
  let minutes = Math.max(0, minutesBetween(start, exit) - lunch);

  const p = s.permission;
  if (p?.kind === "horas" && p.startTime && p.hours) {
    const pStart = zonedToUtc(date, p.startTime);
    const pEnd = new Date(pStart.getTime() + Math.round(p.hours * 60) * 60000);
    const from = pStart > start ? pStart : start;
    const to = pEnd < exit ? pEnd : exit;
    if (to > from) minutes -= minutesBetween(from, to);
  }
  return minutes - LEGAL_DAILY_MINUTES;
}

// ---------------------------------------------------------------------------
// Reporte diario por empleado (dashboard y Excel)
// ---------------------------------------------------------------------------
export type ReportEmployee = {
  id: string;
  full_name: string;
  cedula: string;
  branch_id: string;
  position: string;
  entry_time: string;
  /** Días de trabajo (ISO 1 = lunes … 7 = domingo). */
  work_days: number[];
  /** Hora por día ({"1":"07:00"}); vacío = misma hora todos los días. */
  entry_times: unknown;
  /** Días sin almuerzo (media jornada). Por defecto ninguno. */
  no_lunch_days?: number[];
  active: boolean;
  created_at: string;
};

export type ReportEvent = {
  employee_id: string;
  event_type: AttendanceEventType;
  occurred_at: string;
  work_date: string;
  branch_id: string | null;
  /** Miniatura de evidencia de esa marcación (si se guardó). */
  evidence_path?: string | null;
};

export type ReportPermission = {
  employee_id: string;
  work_date: string;
  kind: DayPermission["kind"];
  start_time: string | null;
  hours: number | null;
};

export type ReportObservation = {
  employee_id: string;
  work_date: string;
  note: string;
};

/** Día anulado por el administrador ("anulado": solo ese empleado; "feriado": se marcó para todos). */
export type DayAnnulment = { kind: "anulado" | "feriado"; reason: string | null };

export type ReportAnnulment = {
  employee_id: string;
  work_date: string;
  kind: string;
  reason: string | null;
};

/** "Feriado" o "Anulado" (con el motivo si lo hay). */
export function annulmentLabel(a: DayAnnulment, withReason = false): string {
  const base = a.kind === "feriado" ? "Feriado" : "Anulado";
  return withReason && a.reason ? `${base}: ${a.reason}` : base;
}

export type ReportRow = DaySummary & {
  employeeId: string;
  employeeName: string;
  cedula: string;
  position: string;
  branchId: string;
  /** Hora de entrada de ese día ("HH:MM") o "Libre" si no le tocaba trabajar. */
  entryTime: string;
  /** Marcó en un día que no es de su horario (no cuenta atraso). */
  dayOff: boolean;
  /** Foto del día para el Excel: la de la ENTRADA o, si no hay, la de la primera marcación. */
  photoPath: string | null;
  /** Observación del administrador para ese día (o null). */
  observation: string | null;
  /** Horas suplementarias del día en minutos (lunes a viernes; negativo = debe). */
  supplementaryMinutes: number | null;
  /** Se calcularon con salida o almuerzo asumidos (no marcó bien). */
  supplementaryAssumed: boolean;
  /**
   * Día anulado (o feriado): se muestra tachado y NO cuenta para nada (horas, suplementarias,
   * atraso, exceso de almuerzo, faltas). Los valores del día se conservan solo para verlos.
   */
  annulment: DayAnnulment | null;

  // ---- Calendario laboral v2 (motor de jornadas) ----
  /** Acumulador de horas del día (un feriado en sábado va a "feriado"). */
  dayCategory: DayCategory;
  /** Día de la semana como categoría (para consultas: "sabado" aunque sea feriado). */
  weekdayCategory: WeekdayCategory;
  dayKind: DayKind;
  /** Nombre del feriado o evento del calendario. */
  dayName: string | null;
  /** Sucursal efectiva de la jornada (donde marcó o donde le tocaba). */
  effectiveBranchId: string;
  /** Debía asistir (si no marca, es falta). */
  mandatory: boolean;
  attendanceMode: AttendanceMode;
  jornadaSource: JornadaSource;
  /** Hora de salida programada "HH:MM" (o null). */
  scheduledExit: string | null;
  /** Minutos que se fue antes de la salida programada (solo con salida real). */
  earlyExitMinutes: number;
  /** Tiempo REAL entre marcaciones (sin horas asumidas): null si falta la salida. */
  realWorkedMinutes: number | null;
  /** Horas del acumulador ordinario (lunes a viernes; mismo cálculo de siempre, con asumidas). */
  ordinaryMinutes: number;
  saturdayMinutes: number;
  sundayMinutes: number;
  holidayMinutes: number;
  /** Falta: debía asistir y no marcó nada (sin permiso ni anulación). */
  absent: boolean;
};

/** Tiempo real entre marcaciones: entrada → salida (o → salida al almuerzo si no volvió), menos el almuerzo marcado. */
export function realWorkedMinutes(s: DaySummary): number | null {
  if (!s.entrada) return null;
  if (s.salidaFinal) {
    const lunch = s.salidaAlmuerzo && s.regresoAlmuerzo ? minutesBetween(s.salidaAlmuerzo, s.regresoAlmuerzo) : 0;
    return Math.max(0, minutesBetween(s.entrada, s.salidaFinal) - Math.max(0, lunch));
  }
  if (s.leftAtLunch && s.salidaAlmuerzo) return Math.max(0, minutesBetween(s.entrada, s.salidaAlmuerzo));
  return null;
}

export function buildDailyReport(input: {
  employees: ReportEmployee[];
  events: ReportEvent[];
  from: string;
  to: string;
  today: string;
  now: Date;
  toleranceMinutes: number;
  lunchAllowedMinutes: number;
  lunchToleranceMinutes?: number;
  assumedExitTime?: string | null;
  halfDayExitTime?: string | null;
  lunchCutoffTime?: string | null;
  dayCloseTime?: string | null;
  /** Tolerancias con fecha de vigencia; sin esto se usan toleranceMinutes / lunchToleranceMinutes. */
  tolerancePeriods?: TolerancePeriod[];
  permissions?: ReportPermission[];
  observations?: ReportObservation[];
  annulments?: ReportAnnulment[];
  /** Calendario laboral v2. Sin esto (o vacío) el cálculo es idéntico al anterior. */
  jornadaConfig?: JornadaConfig;
}): ReportRow[] {
  const config = input.jornadaConfig ?? EMPTY_JORNADA_CONFIG;
  const jornadaOpts = {
    defaultExitTime: input.assumedExitTime ?? "17:00",
    halfDayExitTime: input.halfDayExitTime ?? "13:00",
  };
  const branchByKey = new Map<string, string>();
  for (const ev of input.events) {
    if (ev.branch_id && (ev.event_type === "ENTRADA" || !branchByKey.has(`${ev.employee_id}|${ev.work_date}`))) {
      branchByKey.set(`${ev.employee_id}|${ev.work_date}`, ev.branch_id);
    }
  }
  const byKey = new Map<string, Partial<Record<AttendanceEventType, Date>>>();
  for (const ev of input.events) {
    const key = `${ev.employee_id}|${ev.work_date}`;
    const rec = byKey.get(key) ?? {};
    rec[ev.event_type] = new Date(ev.occurred_at);
    byKey.set(key, rec);
  }

  const order: AttendanceEventType[] = ["ENTRADA", "SALIDA_ALMUERZO", "REGRESO_ALMUERZO", "SALIDA_FINAL"];
  const photoByKey = new Map<string, { path: string; rank: number }>();
  for (const ev of input.events) {
    if (!ev.evidence_path) continue;
    const key = `${ev.employee_id}|${ev.work_date}`;
    const rank = order.indexOf(ev.event_type);
    const current = photoByKey.get(key);
    if (!current || rank < current.rank) photoByKey.set(key, { path: ev.evidence_path, rank });
  }

  const permissionByKey = new Map<string, DayPermission>();
  for (const p of input.permissions ?? []) {
    permissionByKey.set(`${p.employee_id}|${p.work_date}`, { kind: p.kind, startTime: p.start_time, hours: p.hours });
  }

  const observationByKey = new Map<string, string>();
  for (const o of input.observations ?? []) observationByKey.set(`${o.employee_id}|${o.work_date}`, o.note);

  const annulmentByKey = new Map<string, DayAnnulment>();
  for (const a of input.annulments ?? []) {
    annulmentByKey.set(`${a.employee_id}|${a.work_date}`, {
      kind: a.kind === "feriado" ? "feriado" : "anulado",
      reason: a.reason?.trim() || null,
    });
  }

  const lastDay = input.to > input.today ? input.today : input.to;
  const dates = input.from <= lastDay ? dateRange(input.from, lastDay) : [];
  const rows: ReportRow[] = [];

  for (const emp of input.employees) {
    const createdDate = dateInTz(new Date(emp.created_at));
    const schedule = scheduleFromRow(emp);
    for (const date of dates) {
      const events = byKey.get(`${emp.id}|${date}`);
      const permission = permissionByKey.get(`${emp.id}|${date}`) ?? null;
      const observation = observationByKey.get(`${emp.id}|${date}`) ?? null;
      const hasEvents = !!events && Object.keys(events).length > 0;
      // Jornada del día según el motor (sin configuración: igual que antes).
      const j = resolveJornada(
        config,
        { id: emp.id, branchId: emp.branch_id, schedule },
        date,
        { ...jornadaOpts, branchId: branchByKey.get(`${emp.id}|${date}`) ?? null },
      );
      const workDay = j.legacy ? worksOn(schedule, date) : j.entryTime !== null;
      // Un día con observación siempre se muestra (la escribió el administrador).
      if (!hasEvents && !permission && !observation) {
        // Sin marcaciones: solo si DEBÍA asistir (obligatoria), con el empleado activo y ya registrado.
        // Rotativos (domingos, feriados), días cerrados y días que no trabaja: sin falta.
        if (!emp.active || date < createdDate || !j.mandatory) continue;
      }
      // Tolerancias que regían ESE día (cambiarlas no recalcula días anteriores).
      const tol = toleranceFor(input.tolerancePeriods, date, {
        entry: input.toleranceMinutes,
        lunch: input.lunchToleranceMinutes ?? 0,
      });
      // Sábados, domingos, feriados y jornadas especiales (motor nuevo): nunca se inventa la salida.
      const noAssumed = !j.legacy && j.category !== "ordinaria";
      const rules: DayRules = {
        entryTime: j.entryTime ?? entryTimeFor(schedule, date),
        toleranceMinutes: j.toleranceMinutes ?? tol.entry,
        lunchAllowedMinutes: j.lunchMinutes ?? input.lunchAllowedMinutes,
        lunchToleranceMinutes: tol.lunch,
        assumedExitTime: noAssumed ? null : input.assumedExitTime,
        halfDayExitTime: noAssumed ? null : input.halfDayExitTime,
        lunchCutoffTime: input.lunchCutoffTime,
        dayCloseTime: input.dayCloseTime,
        lunchExpected: j.legacy ? hasLunch(schedule, date) : j.lunchExpected,
      };
      const summary = summarizeDay(date, events ?? {}, rules, { today: input.today, now: input.now }, permission);
      if (!workDay) {
        // Día libre: no hay hora de entrada esperada, así que no hay atraso.
        summary.lateMinutes = 0;
        summary.flagged = summary.lunchExcessMinutes > 0;
        if (!hasEvents && !permission) summary.status = "libre";
      }
      const annulment = annulmentByKey.get(`${emp.id}|${date}`) ?? null;
      const real = realWorkedMinutes(summary);
      const counted = annulment ? 0 : null;
      const earlyExit =
        summary.salidaFinal && j.exitTime && workDay
          ? Math.max(0, minutesBetween(summary.salidaFinal, zonedToUtc(date, j.exitTime)))
          : 0;
      const supplementary = workDay && j.category === "ordinaria" ? computeSupplementary(date, summary, rules) : null;
      rows.push({
        ...summary,
        employeeId: emp.id,
        employeeName: emp.full_name,
        cedula: emp.cedula,
        position: emp.position,
        branchId: emp.branch_id,
        entryTime: workDay ? (j.entryTime ?? entryTimeFor(schedule, date)) : "Libre",
        dayOff: !workDay,
        photoPath: photoByKey.get(`${emp.id}|${date}`)?.path ?? null,
        observation,
        // Solo en sus días de trabajo de lunes a viernes (los feriados van aparte).
        supplementaryMinutes: supplementary,
        supplementaryAssumed: Boolean(summary.assumedExit || summary.assumedLunch),
        // La anulación no hace aparecer filas: solo tacha las que ya se muestran.
        annulment,
        dayCategory: j.category,
        weekdayCategory: j.weekdayCategory,
        dayKind: j.kind,
        dayName: j.name,
        effectiveBranchId: j.branchId,
        mandatory: j.mandatory,
        attendanceMode: j.mode,
        jornadaSource: j.source,
        scheduledExit: workDay ? j.exitTime : null,
        earlyExitMinutes: annulment ? 0 : earlyExit,
        realWorkedMinutes: real,
        // Cada intervalo va a UN solo acumulador (nunca se cuenta dos veces).
        ordinaryMinutes: counted ?? (j.category === "ordinaria" || j.category === "especial" ? (summary.workedMinutes ?? 0) : 0),
        saturdayMinutes: counted ?? (j.category === "sabado" ? (j.legacy ? (summary.workedMinutes ?? 0) : (real ?? 0)) : 0),
        sundayMinutes: counted ?? (j.category === "domingo" ? (j.legacy ? (summary.workedMinutes ?? 0) : (real ?? 0)) : 0),
        holidayMinutes: counted ?? (j.category === "feriado" ? (real ?? 0) : 0),
        absent: !annulment && j.mandatory && summary.status === "sin_marcaciones",
      });
    }
  }

  rows.sort((a, b) => (a.date === b.date ? a.employeeName.localeCompare(b.employeeName, "es") : a.date < b.date ? 1 : -1));
  return rows;
}

export const STATUS_LABEL: Record<DayStatus, string> = {
  completo: "Completo",
  incompleto: "Incompleto",
  sin_marcaciones: "Incompleto (sin marcaciones)",
  en_curso: "En curso",
  permiso: "Permiso (todo el día)",
  libre: "Día libre",
};

// ---------------------------------------------------------------------------
// Totales por empleado (resumen del dashboard y hoja "Resumen" del Excel)
// ---------------------------------------------------------------------------
export type EmployeeTotals = {
  employeeId: string;
  employeeName: string;
  branchId: string;
  /** Días con entrada marcada. */
  daysWorked: number;
  daysComplete: number;
  /** Días con entrada que no marcó completos (amarillo "Incompleto"). */
  daysBadlyMarked: number;
  /** Días con entrada pero sin horas calculables (faltan marcaciones del almuerzo). */
  daysWithoutHours: number;
  /** Días de trabajo sin ninguna marcación ni permiso. */
  absences: number;
  permissionDays: number;
  /** Total de horas (marcadas + asumidas), en minutos. */
  workedMinutes: number;
  /** Horas de días bien marcados (reales). */
  markedMinutes: number;
  /** Horas de días que no marcó bien (hasta las 17:00 con 1 h de almuerzo). */
  assumedMinutes: number;
  lateMinutes: number;
  lunchExcessMinutes: number;
  /** Atraso + exceso de almuerzo (informativo; ya no están en las horas reales). */
  lostMinutes: number;
  /** Suma NETA de horas suplementarias (lunes a viernes); negativo = debe tiempo. */
  supplementaryMinutes: number;
  // ---- Calendario laboral v2 ----
  /** Acumulador ordinario (lunes a viernes y jornadas especiales). */
  ordinaryMinutes: number;
  saturdayMinutes: number;
  sundayMinutes: number;
  holidayMinutes: number;
  /** Tiempo real entre marcaciones (sin horas asumidas). */
  realWorkedMinutes: number;
  earlyExitMinutes: number;
  /** Faltas con permiso de día completo. */
  justifiedAbsences: number;
  /** Faltas sin permiso (debía asistir y no marcó). */
  unjustifiedAbsences: number;
  /** Jornadas con entrada y sin salida (o a medias). */
  incompleteDays: number;
  sundaysWorked: number;
};

export type TotalsRow = Omit<EmployeeTotals, "employeeId" | "employeeName" | "branchId">;

export function summarizeByEmployee(rows: ReportRow[]): { employees: EmployeeTotals[]; total: TotalsRow } {
  const blank = (): TotalsRow => ({
    daysWorked: 0,
    daysComplete: 0,
    daysBadlyMarked: 0,
    daysWithoutHours: 0,
    absences: 0,
    permissionDays: 0,
    workedMinutes: 0,
    markedMinutes: 0,
    assumedMinutes: 0,
    lateMinutes: 0,
    lunchExcessMinutes: 0,
    lostMinutes: 0,
    supplementaryMinutes: 0,
    ordinaryMinutes: 0,
    saturdayMinutes: 0,
    sundayMinutes: 0,
    holidayMinutes: 0,
    realWorkedMinutes: 0,
    earlyExitMinutes: 0,
    justifiedAbsences: 0,
    unjustifiedAbsences: 0,
    incompleteDays: 0,
    sundaysWorked: 0,
  });
  const add = (t: TotalsRow, r: ReportRow) => {
    // Día anulado o feriado: no cuenta para nada (ni como falta).
    if (r.annulment) return;
    const excess = r.lunchOngoing ? 0 : r.lunchExcessMinutes;
    if (r.entrada) t.daysWorked += 1;
    if (r.status === "completo") t.daysComplete += 1;
    const assumed = Boolean(r.assumedExit || r.assumedLunch);
    if (r.entrada && r.status === "incompleto") t.daysBadlyMarked += 1;
    if (r.entrada && r.workedMinutes === null && r.status !== "en_curso") t.daysWithoutHours += 1;
    if (r.status === "sin_marcaciones") t.absences += 1;
    if (r.permission) t.permissionDays += 1;
    t.workedMinutes += r.workedMinutes ?? 0;
    if (assumed) t.assumedMinutes += r.workedMinutes ?? 0;
    else t.markedMinutes += r.workedMinutes ?? 0;
    t.lateMinutes += r.lateMinutes;
    t.lunchExcessMinutes += excess;
    t.lostMinutes += r.lateMinutes + excess;
    t.supplementaryMinutes += r.supplementaryMinutes ?? 0;
    t.ordinaryMinutes += r.ordinaryMinutes ?? 0;
    t.saturdayMinutes += r.saturdayMinutes ?? 0;
    t.sundayMinutes += r.sundayMinutes ?? 0;
    t.holidayMinutes += r.holidayMinutes ?? 0;
    t.realWorkedMinutes += r.realWorkedMinutes ?? 0;
    t.earlyExitMinutes += r.earlyExitMinutes ?? 0;
    if (r.status === "permiso") t.justifiedAbsences += 1;
    if (r.absent) t.unjustifiedAbsences += 1;
    if (r.entrada && r.status === "incompleto") t.incompleteDays += 1;
    if (r.entrada && r.weekdayCategory === "domingo") t.sundaysWorked += 1;
  };

  const byEmployee = new Map<string, EmployeeTotals>();
  const total = blank();
  for (const r of rows) {
    let e = byEmployee.get(r.employeeId);
    if (!e) {
      e = { employeeId: r.employeeId, employeeName: r.employeeName, branchId: r.branchId, ...blank() };
      byEmployee.set(r.employeeId, e);
    }
    add(e, r);
    add(total, r);
  }
  const employees = [...byEmployee.values()].sort((a, b) => a.employeeName.localeCompare(b.employeeName, "es"));
  return { employees, total };
}
