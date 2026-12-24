import { NextResponse } from "next/server";
import { businessCode, friendlyDbError } from "@/lib/db-errors";
import { removeEvidence, uploadEvidence } from "@/lib/evidence";
import { SAME_PERSON_MAX_DISTANCE, euclidean, maxPairwiseDistance, meanDescriptor } from "@/lib/face/liveness";
import { kioskError, kioskGuard, logFailedAttempt, readJsonBody } from "@/lib/kiosk/guard";
import { respondIdentified } from "@/lib/kiosk/identified-response";
import { kioskJornadaConfig } from "@/lib/kiosk/jornada-kiosk";
import { pinPhotoBodySchema } from "@/lib/kiosk/schemas";
import { readPinPhoto } from "@/lib/pin/photo";
import { getSettings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { todayInTz } from "@/lib/time";
import { logError } from "@/lib/log";

const RETRY_PHOTO = "No pudimos tomar una foto clara. Mira de frente a la cámara, solo tú, y vuelve a intentarlo.";

/**
 * Foto obligatoria después del PIN correcto. Sin foto válida y guardada NO hay identificación.
 * Comprueba que sigue la misma persona, guarda la foto y recién entonces deja listo el ticket;
 * desde ahí todo es igual que con el rostro (mismas reglas, botones y /api/kiosk/mark).
 */
export async function POST(req: Request) {
  const parsed = pinPhotoBodySchema.safeParse(await readJsonBody(req, 350_000));
  const g = await kioskGuard(req, {
    route: "pin-photo",
    perMinute: 15,
    device: parsed.success ? parsed.data.device : undefined,
    devBranchCode: parsed.success ? parsed.data.branchCode : undefined,
  });
  if (!g.ok) return g.response;
  if (!parsed.success) return kioskError(422, "foto_invalida", RETRY_PHOTO);
  const { ctx } = g;
  const { session, descriptors, thumbnail, scene } = parsed.data;
  const db = supabaseAdmin();

  const { data: s, error } = await db
    .from("kiosk_pin_sessions")
    .select("id, challenge_id, branch_id, candidate_ids, candidate_distances, descriptor, verified_employee_id")
    .eq("id", session)
    .eq("ip", ctx.ip)
    .eq("user_agent", ctx.userAgent)
    .is("closed_at", null)
    .is("completed_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) logError("kiosk-pin-foto", error);
  if (!s?.descriptor || !s.verified_employee_id) {
    return kioskError(409, "pin_sesion_vencida", friendlyDbError({ message: "PIN_SESION_VENCIDA" }));
  }

  // La persona de la foto es la misma que miró a la cámara al principio.
  const first = JSON.parse(s.descriptor) as number[];
  if (
    maxPairwiseDistance(descriptors) > SAME_PERSON_MAX_DISTANCE ||
    euclidean(meanDescriptor(descriptors), first) > SAME_PERSON_MAX_DISTANCE
  ) {
    await logFailedAttempt({
      reason: "liveness_fallido",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      branchId: ctx.branchId,
      thumbnail,
      details: { motivo: "cambio_de_rostro_al_confirmar_pin" },
    });
    return kioskError(422, "foto_invalida", "La persona frente a la cámara cambió. Debe estar quien escribió el PIN.");
  }
  const photo = await readPinPhoto(thumbnail, scene);
  if (!photo) return kioskError(422, "foto_invalida", RETRY_PHOTO);

  const { data: emp } = await db.from("employees").select("full_name").eq("id", s.verified_employee_id).maybeSingle();
  if (!emp) return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");

  return respondIdentified({
    ticketId: s.challenge_id,
    match: {
      employee_id: s.verified_employee_id,
      full_name: emp.full_name,
      distance: s.candidate_distances[s.candidate_ids.indexOf(s.verified_employee_id)] ?? 0,
    },
    branchId: s.branch_id,
    settings: await getSettings(),
    jornadaConfig: await kioskJornadaConfig(db),
    confirmWithPhoto: () => savePhotoAndConfirm(),
  });

  async function savePhotoAndConfirm(): Promise<NextResponse | null> {
    const today = todayInTz();
    const [facePath, scenePath] = await Promise.all([
      uploadEvidence("eventos", today, photo!.face),
      uploadEvidence("eventos", today, photo!.scene),
    ]);
    if (!facePath || !scenePath) {
      await removeEvidence([facePath, scenePath]);
      return kioskError(503, "foto_no_guardada", "No se pudo guardar la foto. No se registró nada. Vuelve a intentarlo.");
    }
    const { error: doneError } = await db.rpc("kiosk_pin_complete", {
      p_session_id: s!.id,
      p_ip: ctx.ip,
      p_user_agent: ctx.userAgent,
      p_evidence_path: facePath,
      p_scene_path: scenePath,
      p_photo_sha256: photo!.sha256,
    });
    if (!doneError) return null;
    // Nada quedó identificado: la foto recién subida no pertenece a ninguna marcación.
    await removeEvidence([facePath, scenePath]);
    const code = businessCode(doneError);
    if (!code) logError("kiosk-pin-completar", doneError);
    return kioskError(
      code ? 409 : 503,
      (code ?? "servicio").toLowerCase(),
      friendlyDbError(doneError, "Servicio no disponible. Intenta en un momento."),
    );
  }
}
