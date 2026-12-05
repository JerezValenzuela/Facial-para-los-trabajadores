import { NextResponse } from "next/server";
import { entryBodySchema } from "@/lib/kiosk/schemas";
import { type FailedReason, kioskError, kioskGuard, logFailedAttempt, readJsonBody } from "@/lib/kiosk/guard";
import { SAME_PERSON_MAX_DISTANCE, maxPairwiseDistance, meanDescriptor } from "@/lib/face/liveness";
import { isQuickEntryBranch, quickEntryDecision } from "@/lib/kiosk/quick-entry";
import { markResult } from "@/lib/kiosk/mark-result";
import { FORGOT_EXIT_LOOKBACK_DAYS, findForgottenExit, forgottenExitDayLabel } from "@/lib/attendance/forgot-exit";
import { businessCode, friendlyDbError } from "@/lib/db-errors";
import { getSettings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { decodeJpegDataUrl, SCENE_MAX_BYTES, uploadEvidence } from "@/lib/evidence";
import { addDays, todayInTz } from "@/lib/time";
import { logError } from "@/lib/log";

/**
 * ENTRADA AUTOMÁTICA (solo sucursales de QUICK_ENTRY_BRANCH_CODES, hoy Pucará).
 * El trabajador mira de frente y, si su rostro coincide con UN empleado de la sucursal
 * (mismo umbral de siempre) y todavía no marcó nada hoy, se registra la ENTRADA.
 *  - Sin coincidencia o ambiguo: no se registra nada.
 *  - Ya marcó hace poco (sigue frente a la cámara): no se registra nada.
 *  - Le toca otra marcación: responde "needs_liveness" y el kiosco sigue con el
 *    flujo normal (giros de cabeza + botones), sin cambios.
 * La función de BD sigue impidiendo una segunda entrada en el mismo día.
 */
export async function POST(req: Request) {
  const raw = await readJsonBody(req, 350_000);
  const parsed = entryBodySchema.safeParse(raw);
  const g = await kioskGuard(req, {
    route: "entry",
    perMinute: 20,
    device: parsed.success ? parsed.data.device : undefined,
    devBranchCode: parsed.success ? parsed.data.branchCode : undefined,
  });
  if (!g.ok) return g.response;
  const { ctx } = g;

  if (!parsed.success) {
    await logFailedAttempt({ reason: "datos_invalidos", ip: ctx.ip, userAgent: ctx.userAgent, branchId: ctx.branchId });
    return kioskError(400, "datos_invalidos", "Datos inválidos. Intenta de nuevo.");
  }
  if (!ctx.branchId || !isQuickEntryBranch(ctx.branchCode)) {
    // Otras sucursales: siempre con prueba de vida.
    return kioskError(403, "no_aplica", "Esta sucursal marca con verificación completa.");
  }
  const { descriptors, thumbnail, scene } = parsed.data;
  const db = supabaseAdmin();
  const settings = await getSettings();
  const base = { ip: ctx.ip, userAgent: ctx.userAgent, branchId: ctx.branchId };

  // 1) Ticket de un solo uso para esta marcación, creado aquí mismo (SIN reto de
  //    giros de cabeza: la entrada automática no tiene prueba de vida). Queda ligado a
  //    la IP del equipo y a la sucursal; la función de BD lo exige para registrar.
  const nowIso = new Date().toISOString();
  const { data: ch, error: chErr } = await db
    .from("kiosk_challenges")
    .insert({
      steps: [],
      ip: ctx.ip,
      user_agent: ctx.userAgent,
      branch_id: ctx.branchId,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      consumed_at: nowIso,
    })
    .select("id")
    .single();
  if (chErr || !ch) {
    logError("kiosk-entry-ticket", chErr);
    return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");
  }

  // 2) Misma persona en las capturas
  const spread = maxPairwiseDistance(descriptors);
  if (spread > SAME_PERSON_MAX_DISTANCE) {
    await logFailedAttempt({
      ...base,
      reason: "liveness_fallido",
      thumbnail,
      details: { motivo: "cambio_de_rostro", dispersion: Number(spread.toFixed(3)), flujo: "entrada_automatica" },
    });
    return kioskError(422, "liveness", "Detectamos un cambio de rostro. Intenta de nuevo.");
  }

  // 3) Comparación facial con el mismo umbral, solo empleados de esta sucursal
  const { data: matches, error: mErr } = await db.rpc("kiosk_match_face", {
    p_descriptor: JSON.stringify(meanDescriptor(descriptors)),
    p_limit: 3,
    p_branch_id: ctx.branchId,
  });
  if (mErr) {
    logError("kiosk-entry-match", mErr);
    return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");
  }
  const threshold = settings.face_match_threshold;
  const best = matches?.[0];
  const under = (matches ?? []).filter((m) => m.distance < threshold);
  if (under.length === 0) {
    await logFailedAttempt({
      ...base,
      reason: "cara_desconocida",
      thumbnail,
      distance: best?.distance ?? null,
      details: { umbral: threshold, mejor_distancia: best ? Number(best.distance.toFixed(3)) : null, flujo: "entrada_automatica" },
    });
    return kioskError(
      404,
      "desconocido",
      "No te reconocimos. Acércate, mejora la luz e intenta otra vez. Si eres nuevo, pide al administrador que registre tu rostro.",
    );
  }
  if (under.length > 1) {
    await logFailedAttempt({
      ...base,
      reason: "ambiguedad",
      thumbnail,
      distance: under[0].distance,
      details: { umbral: threshold, distancias: under.map((m) => Number(m.distance.toFixed(3))), flujo: "entrada_automatica" },
    });
    return kioskError(409, "ambiguo", "No pudimos identificarte con certeza. Intenta de nuevo con mejor iluminación.");
  }
  const match = under[0];
  const firstName = match.full_name.split(/\s+/)[0];

  // 4) ¿Le toca la entrada?
  const { data: statusRows, error: sErr } = await db.rpc("kiosk_employee_status", { p_employee_id: match.employee_id });
  const status = statusRows?.[0];
  if (sErr || !status) {
    logError("kiosk-entry-status", sErr);
    return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");
  }
  const decision = quickEntryDecision(status, settings.cooldown_seconds);
  if (decision === "cooldown") {
    return NextResponse.json({
      ok: true,
      status: "cooldown",
      employee: { firstName },
      waitSeconds: settings.cooldown_seconds - (status.seconds_since_last ?? 0),
    });
  }
  if (decision === "needs_liveness") {
    return NextResponse.json({ ok: true, status: "needs_liveness" });
  }

  // 5) Registrar la ENTRADA (atómico en la BD: orden, una sola entrada por día, cooldown)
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
      branch_id: ctx.branchId,
    })
    .eq("id", ch.id);
  if (upErr) {
    logError("kiosk-entry-ticket", upErr);
    return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");
  }

  const { data, error } = await db.rpc("kiosk_register_attendance", {
    p_challenge_id: ch.id,
    p_event_type: "ENTRADA",
    p_ip: ctx.ip,
    p_ticket_ttl_seconds: 90,
  });
  if (error || !data?.[0]) {
    const code = businessCode(error);
    if (!code) logError("kiosk-entry-mark", error);
    const reasons: Record<string, FailedReason> = {
      FUERA_DE_ORDEN: "fuera_de_orden",
      COOLDOWN: "cooldown",
      JORNADA_COMPLETA: "jornada_completa",
      EMPLEADO_INACTIVO: "empleado_inactivo",
    };
    await logFailedAttempt({
      ...base,
      reason: (code && reasons[code]) || "datos_invalidos",
      employeeId: match.employee_id,
      details: { codigo: code ?? "error", evento: "ENTRADA", flujo: "entrada_automatica" },
    });
    // Otra petición ya registró la entrada (doble envío): no se marca dos veces.
    if (code === "FUERA_DE_ORDEN" || code === "COOLDOWN") {
      return NextResponse.json({ ok: true, status: "cooldown", employee: { firstName }, waitSeconds: settings.cooldown_seconds });
    }
    return kioskError(409, (code ?? "error").toLowerCase(), friendlyDbError(error, "No se pudo registrar la marcación."));
  }

  // Aviso "olvidaste marcar tu salida" (como en el flujo normal: primera marcación del día).
  const today = todayInTz();
  const { data: recentEvents } = await db
    .from("attendance_events")
    .select("work_date, event_type")
    .eq("employee_id", match.employee_id)
    .lt("work_date", today)
    .gte("work_date", addDays(today, -FORGOT_EXIT_LOOKBACK_DAYS));
  const forgottenDay = findForgottenExit(recentEvents ?? [], today);

  return NextResponse.json({
    ...(await markResult(data[0], "ENTRADA")),
    status: "marked",
    forgotExit: forgottenDay ? { date: forgottenDay, label: forgottenExitDayLabel(forgottenDay, today) } : null,
  });
}
