import "server-only";
import { after } from "next/server";
import { EVENT_LABEL, type AttendanceEventType } from "@/lib/attendance/events";
import { computeLateMinutes, computeLunch } from "@/lib/attendance/calc";
import { entryTimeFor, scheduleFromRow, worksOn } from "@/lib/attendance/schedule";
import { getSettings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { raiseAlert } from "@/lib/alerts";
import { formatDurationWords, formatMinutes, formatTime } from "@/lib/time";

export type RegisteredRow = {
  employee_id: string;
  occurred_at: string;
  work_date: string;
  branch_id: string;
};

/**
 * Respuesta para el kiosco tras registrar una marcación: hora oficial y el mensaje
 * (a tiempo / atraso, tiempo de almuerzo, exceso). Si hubo exceso de almuerzo, deja
 * programada la alerta. Lo usan la marcación normal y la entrada automática.
 */
export async function markResult(row: RegisteredRow, eventType: AttendanceEventType) {
  const db = supabaseAdmin();
  const settings = await getSettings();
  const { data: emp } = await db
    .from("employees")
    .select("full_name, entry_time, work_days, entry_times, branches(name)")
    .eq("id", row.employee_id)
    .maybeSingle();
  const fullName = emp?.full_name ?? "";
  const occurredAt = new Date(row.occurred_at);
  let info: string | null = null;
  let warn = false;

  const schedule = emp ? scheduleFromRow(emp) : null;
  if (eventType === "ENTRADA" && schedule && !worksOn(schedule, row.work_date)) {
    info = "Hoy es tu día libre · entrada registrada";
  } else if (eventType === "ENTRADA" && emp && schedule) {
    // Un permiso de hoy que cubra la hora de entrada no cuenta como atraso.
    const { data: perm } = await db
      .from("permissions")
      .select("kind, start_time, hours")
      .eq("employee_id", row.employee_id)
      .eq("work_date", row.work_date)
      .maybeSingle();
    const late = computeLateMinutes(
      occurredAt,
      row.work_date,
      {
        entryTime: entryTimeFor(schedule, row.work_date),
        toleranceMinutes: settings.entry_tolerance_minutes,
        lunchAllowedMinutes: settings.lunch_allowed_minutes,
      },
      perm ? { kind: perm.kind, startTime: perm.start_time, hours: perm.hours } : null,
    );
    warn = late > 0;
    info = late > 0 ? `Atraso: ${formatMinutes(late)}` : perm ? "Con permiso registrado · ¡a tiempo!" : "¡Llegaste a tiempo!";
  }

  if (eventType === "SALIDA_ALMUERZO") {
    const back = new Date(occurredAt.getTime() + settings.lunch_allowed_minutes * 60_000);
    info = `Tienes ${formatDurationWords(settings.lunch_allowed_minutes)} de almuerzo · regresa a las ${formatTime(back)}`;
  }

  if (eventType === "REGRESO_ALMUERZO") {
    const { data: out } = await db
      .from("attendance_events")
      .select("occurred_at")
      .eq("employee_id", row.employee_id)
      .eq("work_date", row.work_date)
      .eq("event_type", "SALIDA_ALMUERZO")
      .maybeSingle();
    if (out) {
      const lunch = computeLunch(
        new Date(out.occurred_at),
        occurredAt,
        settings.lunch_allowed_minutes,
        settings.lunch_tolerance_minutes,
      );
      warn = lunch.excess > 0;
      const allowed = formatDurationWords(settings.lunch_allowed_minutes);
      const grace = settings.lunch_tolerance_minutes ? ` + ${settings.lunch_tolerance_minutes} min de tolerancia` : "";
      info =
        lunch.excess > 0
          ? `Tomaste ${formatMinutes(lunch.minutes)} de almuerzo (tenías ${allowed}${grace}): ${formatMinutes(lunch.excess)} de exceso`
          : `Tomaste ${formatMinutes(lunch.minutes)} de almuerzo (tenías ${allowed}) · ¡A tiempo!`;
      if (lunch.excess > 0 && settings.alert_lunch_excess) {
        const branchName = (emp?.branches as { name: string } | null)?.name ?? "sin sucursal";
        // Se registra (y envía si ALERTS_ENABLED=true) después de responder al kiosco.
        after(() =>
          raiseAlert({
            type: "exceso_almuerzo",
            dedupeKey: `exceso_almuerzo:${row.employee_id}:${row.work_date}`,
            employeeId: row.employee_id,
            branchId: row.branch_id,
            workDate: row.work_date,
            message: `🍽️ ${fullName} (${branchName}) regresó del almuerzo con ${lunch.excess} min de exceso. Almuerzo de ${lunch.minutes} min; permitido ${settings.lunch_allowed_minutes} min. Regreso: ${formatTime(occurredAt)}.`,
            payload: {
              exceso_minutos: lunch.excess,
              almuerzo_minutos: lunch.minutes,
              permitido: settings.lunch_allowed_minutes,
              tolerancia: settings.lunch_tolerance_minutes,
              sucursal: branchName,
            },
          }),
        );
      }
    }
  }

  return {
    ok: true as const,
    eventType,
    eventLabel: EVENT_LABEL[eventType],
    occurredAt: row.occurred_at,
    time: formatTime(occurredAt, true),
    firstName: fullName.split(/\s+/)[0],
    info,
    warn,
  };
}
