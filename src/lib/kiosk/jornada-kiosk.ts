import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { extraEmployeesForBranch, resolveJornada, type Jornada, type JornadaConfig } from "@/lib/attendance/jornada";
import { loadJornadaConfig } from "@/lib/attendance/jornada-data";
import { scheduleFromRow } from "@/lib/attendance/schedule";
import type { Settings } from "@/lib/settings";
import { todayInTz } from "@/lib/time";
import { logError } from "@/lib/log";

/**
 * Calendario laboral en el kiosco (SIEMPRE en el servidor; la base de datos vuelve
 * a validar al registrar). Si la migración no está aplicada o falla la lectura,
 * devuelve null y el kiosco funciona exactamente como antes.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function kioskJornadaConfig(db: SupabaseClient<any>): Promise<JornadaConfig | null> {
  try {
    const today = todayInTz();
    const { config, available } = await loadJornadaConfig(db, { from: today, to: today });
    return available ? config : null;
  } catch (e) {
    logError("kiosk-jornada", e);
    return null;
  }
}

/** IDs de empleados de otras sucursales que hoy pueden marcar en esta (para el reconocimiento). */
export function kioskExtraEmployees(config: JornadaConfig | null, branchId: string | null): string[] {
  if (!config || !branchId) return [];
  return extraEmployeesForBranch(config, branchId, todayInTz());
}

/** Jornada de hoy del empleado en la sucursal del kiosco (o null sin calendario). */
export async function kioskEmployeeJornada(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: SupabaseClient<any>,
  config: JornadaConfig | null,
  employeeId: string,
  branchId: string | null,
  settings: Settings,
): Promise<Jornada | null> {
  if (!config) return null;
  const { data: emp } = await db
    .from("employees")
    .select("id, branch_id, work_days, entry_time, entry_times, no_lunch_days")
    .eq("id", employeeId)
    .maybeSingle();
  if (!emp) return null;
  return resolveJornada(config, { id: emp.id, branchId: emp.branch_id, schedule: scheduleFromRow(emp) }, todayInTz(), {
    defaultExitTime: settings.default_exit_time,
    halfDayExitTime: settings.half_day_exit_time,
    branchId: branchId ?? emp.branch_id,
  });
}
