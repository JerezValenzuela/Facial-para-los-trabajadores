import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";
import { toleranceFor, type TolerancePeriod } from "@/lib/attendance/tolerance";
import { todayInTz } from "@/lib/time";

export type Settings = Database["public"]["Tables"]["settings"]["Row"];

export const DEFAULT_SETTINGS: Settings = {
  id: 1,
  entry_tolerance_minutes: 7,
  lunch_allowed_minutes: 60,
  lunch_tolerance_minutes: 10,
  default_exit_time: "17:00:00",
  half_day_exit_time: "13:00:00",
  no_lunch_after_time: "12:30:00",
  day_close_time: "18:30:00",
  lunch_alert_grace_minutes: 5,
  face_match_threshold: 0.5,
  cooldown_seconds: 60,
  liveness_steps: 2,
  evidence_enabled: true,
  evidence_cleanup_enabled: true,
  evidence_retention_days: 90,
  work_days: [1, 2, 3, 4, 5, 6],
  alert_lunch_excess: true,
  alert_lunch_overdue: true,
  alert_suspicious: true,
  suspicious_attempts_threshold: 5,
  suspicious_window_minutes: 15,
  updated_at: new Date(0).toISOString(),
  updated_by: null,
};

let cache: { value: Settings; at: number } | null = null;
const TTL_MS = 15_000;

/** Misma configuración, con las tolerancias que rigen en `date` (tabla tolerance_periods). */
export function withTolerancesFor(settings: Settings, periods: TolerancePeriod[] | null | undefined, date: string): Settings {
  const tol = toleranceFor(periods, date, {
    entry: settings.entry_tolerance_minutes,
    lunch: settings.lunch_tolerance_minutes,
  });
  return { ...settings, entry_tolerance_minutes: tol.entry, lunch_tolerance_minutes: tol.lunch };
}

/**
 * Configuración para rutas de servidor (kiosco, cron), con las tolerancias vigentes HOY.
 * Caché corta por instancia.
 */
export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const db = supabaseAdmin();
  const [{ data }, { data: periods }] = await Promise.all([
    db.from("settings").select("*").eq("id", 1).maybeSingle(),
    db.from("tolerance_periods").select("starts_on, entry_tolerance_minutes, lunch_tolerance_minutes"),
  ]);
  const value = withTolerancesFor(data ?? DEFAULT_SETTINGS, periods, todayInTz());
  cache = { value, at: Date.now() };
  return value;
}

export function invalidateSettingsCache() {
  cache = null;
}
