import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { todayInTz } from "@/lib/time";
import type { TolerancePeriod } from "./tolerance";
import {
  buildDailyReport,
  type ReportAnnulment,
  type ReportEvent,
  type ReportObservation,
  type ReportPermission,
  type ReportRow,
} from "./calc";
import type { ReportFilters } from "./filters";
import type { JornadaConfig } from "./jornada";
import { loadJornadaConfig } from "./jornada-data";
import { applyReportFilters, reportTotals, type ReportTotals } from "./report-filter";

export type ReportData = {
  rows: ReportRow[];
  branches: { id: string; name: string }[];
  employees: { id: string; full_name: string; branch_id: string; active: boolean }[];
  branchName: Map<string, string>;
  settings: {
    entry_tolerance_minutes: number;
    lunch_allowed_minutes: number;
    lunch_tolerance_minutes: number;
    default_exit_time: string;
    half_day_exit_time: string;
    no_lunch_after_time: string;
    day_close_time: string;
  };
  /** Tolerancias con fecha de vigencia (para encabezados del dashboard y Excel). */
  tolerancePeriods: TolerancePeriod[];
  totals: ReportTotals;
  /** Calendario laboral usado (vacío si la migración aún no está aplicada). */
  jornadaConfig: JornadaConfig;
  /** false = migración del calendario laboral pendiente (todo se calcula como antes). */
  calendarAvailable: boolean;
};

/**
 * Carga los datos del reporte con el cliente del ADMIN (pasa por RLS).
 * Lo usan la tabla del dashboard y la exportación a Excel (mismos filtros).
 */
export async function loadReport(
  supabase: SupabaseClient<Database>,
  filters: ReportFilters,
  now: Date = new Date(),
): Promise<ReportData> {
  let empQuery = supabase
    .from("employees")
    .select("id, full_name, cedula, branch_id, position, entry_time, work_days, entry_times, no_lunch_days, active, created_at")
    .order("full_name");
  // La sucursal se filtra DESPUÉS, por la sucursal efectiva de cada jornada (calendario laboral).
  if (filters.employeeId) empQuery = empQuery.eq("id", filters.employeeId);

  const [{ data: settingsRow }, { data: branches }, { data: employees }, { data: allEmployees }, { data: periods }] = await Promise.all([
    supabase
      .from("settings")
      .select("entry_tolerance_minutes, lunch_allowed_minutes, lunch_tolerance_minutes, default_exit_time, half_day_exit_time, no_lunch_after_time, day_close_time")
      .eq("id", 1)
      .maybeSingle(),
    supabase.from("branches").select("id, name").order("name"),
    empQuery,
    supabase.from("employees").select("id, full_name, branch_id, active").order("full_name"),
    supabase.from("tolerance_periods").select("starts_on, entry_tolerance_minutes, lunch_tolerance_minutes").order("starts_on"),
  ]);
  const tolerancePeriods = periods ?? [];
  const { config: jornadaConfig, available: calendarAvailable } = await loadJornadaConfig(supabase, {
    from: filters.from,
    to: filters.to,
  });

  const settings = settingsRow ?? {
    entry_tolerance_minutes: DEFAULT_SETTINGS.entry_tolerance_minutes,
    lunch_allowed_minutes: DEFAULT_SETTINGS.lunch_allowed_minutes,
    lunch_tolerance_minutes: DEFAULT_SETTINGS.lunch_tolerance_minutes,
    default_exit_time: DEFAULT_SETTINGS.default_exit_time,
    half_day_exit_time: DEFAULT_SETTINGS.half_day_exit_time,
    no_lunch_after_time: DEFAULT_SETTINGS.no_lunch_after_time,
    day_close_time: DEFAULT_SETTINGS.day_close_time,
  };

  const ids = (employees ?? []).map((e) => e.id);
  let events: ReportEvent[] = [];
  if (ids.length) {
    // Paginado: PostgREST limita filas por respuesta.
    const pageSize = 1000;
    for (let fromRow = 0; ; fromRow += pageSize) {
      const { data } = await supabase
        .from("attendance_events")
        .select("employee_id, event_type, occurred_at, work_date, branch_id, evidence_path")
        .gte("work_date", filters.from)
        .lte("work_date", filters.to)
        .in("employee_id", ids)
        .order("occurred_at")
        .range(fromRow, fromRow + pageSize - 1);
      events = events.concat(data ?? []);
      if (!data || data.length < pageSize) break;
    }
  }

  let permissions: ReportPermission[] = [];
  let observations: ReportObservation[] = [];
  let annulments: ReportAnnulment[] = [];
  if (ids.length) {
    const [{ data: perms }, { data: notes }, { data: annulled }] = await Promise.all([
      supabase
        .from("permissions")
        .select("employee_id, work_date, kind, start_time, hours")
        .gte("work_date", filters.from)
        .lte("work_date", filters.to)
        .in("employee_id", ids),
      supabase
        .from("observations")
        .select("employee_id, work_date, note")
        .gte("work_date", filters.from)
        .lte("work_date", filters.to)
        .in("employee_id", ids),
      supabase
        .from("annulled_days")
        .select("employee_id, work_date, kind, reason")
        .gte("work_date", filters.from)
        .lte("work_date", filters.to)
        .in("employee_id", ids),
    ]);
    permissions = perms ?? [];
    observations = notes ?? [];
    annulments = annulled ?? [];
  }

  const allRows = buildDailyReport({
    employees: employees ?? [],
    events,
    permissions,
    observations,
    annulments,
    from: filters.from,
    to: filters.to,
    today: todayInTz(now),
    now,
    toleranceMinutes: settings.entry_tolerance_minutes,
    lunchAllowedMinutes: settings.lunch_allowed_minutes,
    lunchToleranceMinutes: settings.lunch_tolerance_minutes,
    assumedExitTime: settings.default_exit_time,
    halfDayExitTime: settings.half_day_exit_time,
    lunchCutoffTime: settings.no_lunch_after_time,
    dayCloseTime: settings.day_close_time,
    tolerancePeriods,
    jornadaConfig,
  });
  const rows = applyReportFilters(allRows, filters);

  return {
    rows,
    branches: branches ?? [],
    employees: allEmployees ?? [],
    branchName: new Map((branches ?? []).map((b) => [b.id, b.name])),
    settings,
    tolerancePeriods,
    totals: reportTotals(rows),
    jornadaConfig,
    calendarAvailable,
  };
}
