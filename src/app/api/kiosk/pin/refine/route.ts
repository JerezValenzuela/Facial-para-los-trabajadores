import { pinRefineBodySchema } from "@/lib/kiosk/schemas";
import { kioskError, kioskGuard, readJsonBody } from "@/lib/kiosk/guard";
import { SAME_PERSON_MAX_DISTANCE, euclidean, maxPairwiseDistance, meanDescriptor } from "@/lib/face/liveness";
import { respondIdentified } from "@/lib/kiosk/identified-response";
import { kioskExtraEmployees, kioskJornadaConfig } from "@/lib/kiosk/jornada-kiosk";
import { AMBIGUOUS_MESSAGE, LOCKED_MESSAGE, UNRESOLVED_MESSAGE } from "@/lib/kiosk/pin-session";
import { recognizeFace } from "@/lib/kiosk/recognize";
import { pinAvailable } from "@/lib/pin/hash";
import { getSettings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logError } from "@/lib/log";

/**
 * Segunda oportunidad SIN PIN: tres capturas nuevas (1 a 2 segundos). Se identifica solo si
 * las capturas nuevas son claras por sí mismas y señalan a la misma persona que las primeras.
 * Si no, responde "pin_requerido" (alguno de los candidatos tiene PIN) o el rechazo habitual.
 */
export async function POST(req: Request) {
  const parsed = pinRefineBodySchema.safeParse(await readJsonBody(req, 350_000));
  const g = await kioskGuard(req, {
    route: "pin-refine",
    perMinute: 15,
    device: parsed.success ? parsed.data.device : undefined,
    devBranchCode: parsed.success ? parsed.data.branchCode : undefined,
  });
  if (!g.ok) return g.response;
  if (!parsed.success) return kioskError(400, "datos_invalidos", "Datos inválidos. Intenta de nuevo.");
  const { ctx } = g;
  const { session, descriptors, thumbnail, scene } = parsed.data;
  const db = supabaseAdmin();

  // Una sola vez por sesión, del mismo equipo y vigente.
  const nowIso = new Date().toISOString();
  const { data: s, error } = await db
    .from("kiosk_pin_sessions")
    .update({ refined_at: nowIso })
    .eq("id", session)
    .eq("ip", ctx.ip)
    .eq("user_agent", ctx.userAgent)
    .is("refined_at", null)
    .is("closed_at", null)
    .is("verified_at", null)
    .gt("expires_at", nowIso)
    .select("id, challenge_id, branch_id, candidate_ids, descriptor")
    .maybeSingle();
  if (error) logError("kiosk-pin-refinar", error);
  if (!s?.descriptor) return kioskError(409, "ambiguo", AMBIGUOUS_MESSAGE);
  const close = () => db.from("kiosk_pin_sessions").update({ closed_at: new Date().toISOString(), descriptor: null }).eq("id", s.id);

  // La misma persona de la primera captura.
  const first = JSON.parse(s.descriptor) as number[];
  if (
    maxPairwiseDistance(descriptors) > SAME_PERSON_MAX_DISTANCE ||
    euclidean(meanDescriptor(descriptors), first) > SAME_PERSON_MAX_DISTANCE
  ) {
    await close();
    return kioskError(422, "liveness", "Detectamos un cambio de rostro. Intenta de nuevo.");
  }

  const settings = await getSettings();
  const jornadaConfig = await kioskJornadaConfig(db);
  const decision = await recognizeFace(db, {
    descriptors,
    branchId: s.branch_id,
    extraEmployeeIds: kioskExtraEmployees(jornadaConfig, s.branch_id),
    threshold: settings.face_match_threshold,
  });
  if (!decision) return kioskError(503, "servicio", "Servicio no disponible. Intenta en un momento.");

  if (decision.kind === "clear" && decision.match.employee_id === s.candidate_ids[0]) {
    await close();
    return respondIdentified({
      jornadaConfig,
      ticketId: s.challenge_id,
      match: decision.match,
      branchId: s.branch_id,
      settings,
      thumbnail,
      scene,
    });
  }

  // Sigue ambiguo, o las dos rondas se contradicen. Los candidatos no cambian: son los de la
  // primera captura, y solo ellos pueden confirmar con su PIN.
  const { data: status, error: stErr } = await db.rpc("kiosk_pin_status", { p_session_id: s.id });
  if (stErr) logError("kiosk-pin-estado", stErr);
  if (status === "listo" && pinAvailable()) {
    return kioskError(409, "pin_requerido", "No hemos podido identificarte con suficiente precisión.");
  }
  await close();
  return kioskError(409, "ambiguo", status === "bloqueado" ? LOCKED_MESSAGE : UNRESOLVED_MESSAGE);
}
