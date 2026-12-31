import "server-only";
import { NextResponse } from "next/server";
import { kioskError } from "@/lib/kiosk/guard";
import { kioskOptions, lunchAllowedToday } from "@/lib/attendance/events";
import { FORGOT_EXIT_LOOKBACK_DAYS, findForgottenExit, forgottenExitDayLabel } from "@/lib/attendance/forgot-exit";
import { toleranceNoticeFor } from "@/lib/attendance/tolerance-notice";
import type { Settings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { decodeJpegDataUrl, SCENE_MAX_BYTES, uploadEvidence } from "@/lib/evidence";
import { addDays, isoWeekday, todayInTz } from "@/lib/time";
import type { JornadaConfig } from "@/lib/attendance/jornada";
import { kioskEmployeeJornada } from "@/lib/kiosk/jornada-kiosk";
import { logError } from "@/lib/log";

/**
 * Empleado ya reconocido: revisa su estado del día, guarda la evidencia, deja el
 * ticket listo para confirmar y responde con los botones (orden obligatorio, días sin
 * almuerzo) o con "ya completó" / "espera". La marcación se guarda después, al pulsar
 * un botón (/api/kiosk/mark). Lo usan la verificación con giros y la de frente (Pucará).
 */
export async function respondIdentified(input: {
  ticketId: string;
  match: { employee_id: string; full_name: string; distance: number };
  branchId: string | null;
  settings: Settings;
  thumbnail?: string;
  scene?: string;
  /** Calendario laboral de hoy (null = migración pendiente: comportamiento anterior). */
  jornadaConfig?: JornadaConfig | null;
  /**
   * Confirmación con PIN: guarda la foto obligatoria y deja listo el ticket (en vez del paso
   * de evidencia normal). Devuelve una respuesta de error, o null si todo quedó guardado.
   */
  confirmWithPhoto?: () => Promise<NextResponse | null>;
}) {
  const { ticketId, match, branchId, settings, thumbnail, scene } = input;
  const db = supabaseAdmin();
  const firstName = match.full_name.split(/\s+/)[0];

  // Estado del día del empleado
  const { data: statusRows, error: sErr } = await db.rpc("kiosk_employee_status", { p_employee_id: match.employee_id });
  const status = statusRows?.[0];
  if (sErr || !status) {
    logError("kiosk-status", sErr);
    return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");
  }
  if (status.day_complete || !status.next_event) {
    return NextResponse.json({
      ok: true,
      status: "complete",
      employee: { firstName, fullName: match.full_name },
      message: "Ya registraste todas tus marcaciones de hoy.",
    });
  }
  if (status.seconds_since_last !== null && status.seconds_since_last < settings.cooldown_seconds) {
    return NextResponse.json({
      ok: true,
      status: "cooldown",
      employee: { firstName, fullName: match.full_name },
      waitSeconds: settings.cooldown_seconds - status.seconds_since_last,
    });
  }

  // Calendario laboral (servidor): sucursal cerrada o sin jornada autorizada → no se marca la entrada.
  const jornada = await kioskEmployeeJornada(db, input.jornadaConfig ?? null, match.employee_id, branchId, settings);
  if (jornada && status.next_event === "ENTRADA") {
    if (!jornada.open) {
      return kioskError(
        403,
        "sucursal_cerrada",
        `Hoy la sucursal está cerrada${jornada.name ? ` (${jornada.name})` : ""}. Si debes trabajar, avisa al administrador.`,
      );
    }
    if (!jornada.authorized) {
      return kioskError(403, "sucursal_no_autorizada", "Hoy no tienes una jornada autorizada en esta sucursal. Avisa al administrador.");
    }
  }

  /** Identificación facial: evidencia (si está habilitada) y ticket listo para confirmar. */
  async function saveFacialTicket(): Promise<NextResponse | null> {
    // Miniatura del rostro + foto completa de la escena.
    let evidencePath: string | null = null;
    let scenePath: string | null = null;
    if (settings.evidence_enabled) {
      const face = decodeJpegDataUrl(thumbnail);
      const sceneJpeg = decodeJpegDataUrl(scene, SCENE_MAX_BYTES);
      [evidencePath, scenePath] = await Promise.all([
        face ? uploadEvidence("eventos", todayInTz(), face) : Promise.resolve(null),
        sceneJpeg ? uploadEvidence("eventos", todayInTz(), sceneJpeg) : Promise.resolve(null),
      ]);
    }

    const { error: upErr } = await db
      .from("kiosk_challenges")
      .update({
        employee_id: match.employee_id,
        match_distance: match.distance,
        identified_at: new Date().toISOString(),
        evidence_path: evidencePath,
        scene_path: scenePath,
        branch_id: branchId,
      })
      .eq("id", ticketId);
    if (upErr) {
      logError("kiosk-ticket", upErr);
      return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");
    }
    return null;
  }

  const failed = await (input.confirmWithPhoto ?? saveFacialTicket)();
  if (failed) return failed;

  // Marcaciones de hoy → las 4 opciones (Entrar, Salir a almuerzo, Regresar, Salir) con su estado.
  // Y las de los últimos días → aviso si el último día trabajado quedó sin salida.
  const today = todayInTz();
  const [{ data: todayEvents }, { data: recentEvents }, { data: emp }] = await Promise.all([
    db
      .from("attendance_events")
      .select("event_type, occurred_at")
      .eq("employee_id", match.employee_id)
      .eq("work_date", today),
    db
      .from("attendance_events")
      .select("work_date, event_type")
      .eq("employee_id", match.employee_id)
      .lt("work_date", today)
      .gte("work_date", addDays(today, -FORGOT_EXIT_LOOKBACK_DAYS)),
    db.from("employees").select("no_lunch_days").eq("id", match.employee_id).maybeSingle(),
  ]);
  // Botones según el ORDEN OBLIGATORIO. Hoy no hay almuerzo si es su día sin
  // almuerzo (ej. sábado) o si entró desde la hora de corte (12:30, ya almorzado).
  const entradaAt = todayEvents?.find((e) => e.event_type === "ENTRADA")?.occurred_at;
  const lunchToday = lunchAllowedToday({
    date: today,
    noLunchDays: emp?.no_lunch_days,
    entrada: entradaAt ? new Date(entradaAt) : null,
    cutoffTime: settings.no_lunch_after_time,
    scheduleLunch: jornada && !jornada.legacy ? jornada.lunchExpected : undefined,
  });
  // Día sin almuerzo por horario (sábado, domingo, feriado…): solo Entrar y Salir.
  const scheduledLunch =
    jornada && !jornada.legacy ? jornada.lunchExpected : !(emp?.no_lunch_days ?? []).includes(isoWeekday(today));
  const options = kioskOptions(todayEvents ?? [], { lunchToday, hideLunch: !scheduledLunch });
  const suggested = options.find((o) => o.status === "available")?.event ?? null;

  // Solo en la primera identificación del día (antes de marcar nada hoy).
  const forgottenDay = todayEvents?.length ? null : findForgottenExit(recentEvents ?? [], today);

  return NextResponse.json({
    ok: true,
    status: "identified",
    ticket: ticketId,
    employee: { firstName, fullName: match.full_name },
    options,
    // Sugerido = el primero que se puede marcar ahora (ej. sábado tras Entrar: Salir).
    suggested,
    forgotExit: forgottenDay ? { date: forgottenDay, label: forgottenExitDayLabel(forgottenDay, today) } : null,
    // Aviso de tolerancia: 1, 2 y 3 de enero de 2027, y el 31 de diciembre en el almuerzo.
    toleranceNotice: toleranceNoticeFor(today, suggested),
    ticketTtlSeconds: 60,
  });
}
