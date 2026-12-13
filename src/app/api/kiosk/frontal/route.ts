import { frontalBodySchema } from "@/lib/kiosk/schemas";
import { kioskError, kioskGuard, logFailedAttempt, readJsonBody } from "@/lib/kiosk/guard";
import { SAME_PERSON_MAX_DISTANCE, maxPairwiseDistance, meanDescriptor } from "@/lib/face/liveness";
import { isFrontalBranch } from "@/lib/kiosk/frontal";
import { respondIdentified } from "@/lib/kiosk/identified-response";
import { kioskExtraEmployees, kioskJornadaConfig } from "@/lib/kiosk/jornada-kiosk";
import { getSettings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logError } from "@/lib/log";

/**
 * IDENTIFICACIÓN DE FRENTE (solo sucursales de QUICK_ENTRY_BRANCH_CODES, hoy Pucará).
 * El trabajador mira de frente; sin giros de cabeza. Si su rostro coincide con UN
 * empleado de la sucursal (mismo umbral de siempre), responde igual que /identify:
 * "Hola, nombre" + los botones según el orden obligatorio y los días sin almuerzo.
 * AQUÍ NO SE GUARDA NINGUNA MARCACIÓN: se guarda al pulsar el botón (/api/kiosk/mark),
 * con las mismas validaciones atómicas de la BD (orden, cooldown, ticket de un uso).
 */
export async function POST(req: Request) {
  const raw = await readJsonBody(req, 350_000);
  const parsed = frontalBodySchema.safeParse(raw);
  const g = await kioskGuard(req, {
    route: "frontal",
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
  if (!ctx.branchId || !isFrontalBranch(ctx.branchCode)) {
    // Otras sucursales: siempre con prueba de vida (giros).
    return kioskError(403, "no_aplica", "Esta sucursal marca con verificación completa.");
  }
  const { descriptors, thumbnail, scene } = parsed.data;
  const db = supabaseAdmin();
  const settings = await getSettings();
  const base = { ip: ctx.ip, userAgent: ctx.userAgent, branchId: ctx.branchId };

  // 1) Ticket de un solo uso para confirmar con el botón, creado aquí (sin reto de giros).
  //    Ligado a la IP del equipo y a la sucursal; /api/kiosk/mark lo exige y lo consume.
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
    logError("kiosk-frontal-ticket", chErr);
    return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");
  }

  // 2) Misma persona en las capturas
  const spread = maxPairwiseDistance(descriptors);
  if (spread > SAME_PERSON_MAX_DISTANCE) {
    await logFailedAttempt({
      ...base,
      reason: "liveness_fallido",
      thumbnail,
      details: { motivo: "cambio_de_rostro", dispersion: Number(spread.toFixed(3)), flujo: "frente" },
    });
    return kioskError(422, "liveness", "Detectamos un cambio de rostro. Intenta de nuevo.");
  }

  // 3) Comparación facial con el mismo umbral, solo empleados de esta sucursal
  // Calendario laboral: también reconoce a quien tiene hoy jornada autorizada en esta
  // sucursal (ej. un trabajador de otra sucursal que cubre el domingo). La BD revalida al marcar.
  const jornadaConfig = await kioskJornadaConfig(db);
  const extraIds = kioskExtraEmployees(jornadaConfig, ctx.branchId);
  const { data: matches, error: mErr } = await db.rpc("kiosk_match_face", {
    p_descriptor: JSON.stringify(meanDescriptor(descriptors)),
    p_limit: 3,
    p_branch_id: ctx.branchId,
    ...(extraIds.length ? { p_extra_employee_ids: extraIds } : {}),
  });
  if (mErr) {
    logError("kiosk-frontal-match", mErr);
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
      details: { umbral: threshold, mejor_distancia: best ? Number(best.distance.toFixed(3)) : null, flujo: "frente" },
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
      details: { umbral: threshold, distancias: under.map((m) => Number(m.distance.toFixed(3))), flujo: "frente" },
    });
    return kioskError(409, "ambiguo", "No pudimos identificarte con certeza. Intenta de nuevo con mejor iluminación.");
  }
  return respondIdentified({
    jornadaConfig,
    ticketId: ch.id,
    match: under[0],
    branchId: ctx.branchId,
    settings,
    thumbnail,
    scene,
  });
}
