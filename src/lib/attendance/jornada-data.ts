/**
 * Carga la configuración del calendario laboral v2 desde Supabase y la convierte
 * al formato del motor (jornada.ts).
 *
 * TOLERANTE: si la migración todavía no se aplicó (tablas inexistentes), devuelve
 * una configuración vacía y todo se calcula EXACTAMENTE como antes. Así este código
 * puede publicarse antes que la migración sin romper nada.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EMPTY_JORNADA_CONFIG,
  type AttendanceMode,
  type BranchScheduleRow,
  type CalendarEntry,
  type DayKind,
  type EmployeeDayRow,
  type JornadaConfig,
} from "./jornada";

export type BranchScheduleDb = {
  branch_id: string;
  iso_dow: number;
  valid_from: string;
  is_open: boolean;
  entry_time: string | null;
  exit_time: string | null;
  lunch_enabled: boolean;
  lunch_minutes: number | null;
  attendance_mode: string;
};
export type CalendarDb = {
  id: string;
  work_date: string;
  branch_id: string | null;
  name: string;
  day_kind: string;
  entry_time: string | null;
  exit_time: string | null;
  lunch_enabled: boolean;
  lunch_minutes: number | null;
  tolerance_minutes: number | null;
  attendance_mode: string;
  notes: string | null;
  active: boolean;
};
export type CalendarStaffDb = { calendar_id: string; employee_id: string };
export type EmployeeDayDb = {
  id: string;
  employee_id: string;
  iso_dow: number;
  valid_from: string;
  works: boolean;
  branch_id: string | null;
  entry_time: string | null;
  exit_time: string | null;
  lunch_enabled: boolean;
  lunch_minutes: number | null;
  mandatory: boolean;
  active: boolean;
  notes: string | null;
};

const t5 = (t: string | null) => (t ? t.slice(0, 5) : null);

export function configFromRows(rows: {
  branchSchedules: BranchScheduleDb[];
  calendar: CalendarDb[];
  staff: CalendarStaffDb[];
  employeeDays: EmployeeDayDb[];
}): JornadaConfig {
  const staffBy = new Map<string, string[]>();
  for (const s of rows.staff) staffBy.set(s.calendar_id, [...(staffBy.get(s.calendar_id) ?? []), s.employee_id]);
  return {
    branchSchedules: rows.branchSchedules.map(
      (b): BranchScheduleRow => ({
        branchId: b.branch_id,
        isoDow: b.iso_dow,
        validFrom: b.valid_from,
        isOpen: b.is_open,
        entryTime: t5(b.entry_time),
        exitTime: t5(b.exit_time),
        lunchEnabled: b.lunch_enabled,
        lunchMinutes: b.lunch_minutes,
        mode: b.attendance_mode as AttendanceMode,
      }),
    ),
    calendar: rows.calendar.map(
      (c): CalendarEntry => ({
        id: c.id,
        date: c.work_date,
        branchId: c.branch_id,
        name: c.name,
        kind: c.day_kind as DayKind,
        entryTime: t5(c.entry_time),
        exitTime: t5(c.exit_time),
        lunchEnabled: c.lunch_enabled,
        lunchMinutes: c.lunch_minutes,
        toleranceMinutes: c.tolerance_minutes,
        mode: c.attendance_mode as AttendanceMode,
        notes: c.notes,
        active: c.active,
        staff: staffBy.get(c.id) ?? [],
      }),
    ),
    employeeDays: rows.employeeDays.map(
      (d): EmployeeDayRow => ({
        id: d.id,
        employeeId: d.employee_id,
        isoDow: d.iso_dow,
        validFrom: d.valid_from,
        works: d.works,
        branchId: d.branch_id,
        entryTime: t5(d.entry_time),
        exitTime: t5(d.exit_time),
        lunchEnabled: d.lunch_enabled,
        lunchMinutes: d.lunch_minutes,
        mandatory: d.mandatory,
        active: d.active,
        notes: d.notes,
      }),
    ),
  };
}

/** ¿El error es "la tabla no existe" (migración pendiente)? */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /does not exist|Could not find the table/i.test(error.message ?? "");
}

export type JornadaLoad = { config: JornadaConfig; available: boolean };

/**
 * Carga todo lo necesario para un rango de fechas. `available` = false si la
 * migración aún no está aplicada (la sección Calendario laboral lo avisa).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadJornadaConfig(db: SupabaseClient<any>, range?: { from: string; to: string }): Promise<JornadaLoad> {
  let cal = db.from("work_calendar").select("*");
  if (range) cal = cal.gte("work_date", range.from).lte("work_date", range.to);
  const [bs, c, ed] = await Promise.all([
    db.from("branch_schedules").select("*"),
    cal,
    db.from("employee_day_schedules").select("*"),
  ]);
  const firstError = bs.error ?? c.error ?? ed.error;
  if (firstError) {
    if (isMissingTable(firstError)) return { config: EMPTY_JORNADA_CONFIG, available: false };
    throw firstError;
  }
  const calendar = (c.data ?? []) as CalendarDb[];
  let staff: CalendarStaffDb[] = [];
  if (calendar.length) {
    const s = await db.from("work_calendar_staff").select("calendar_id, employee_id").in("calendar_id", calendar.map((x) => x.id));
    if (s.error && !isMissingTable(s.error)) throw s.error;
    staff = (s.data ?? []) as CalendarStaffDb[];
  }
  return {
    config: configFromRows({
      branchSchedules: (bs.data ?? []) as BranchScheduleDb[],
      calendar,
      staff,
      employeeDays: (ed.data ?? []) as EmployeeDayDb[],
    }),
    available: true,
  };
}
