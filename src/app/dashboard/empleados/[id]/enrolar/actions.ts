"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type AdminSession, requireAdminSession, UnauthorizedError } from "@/lib/auth";
import type { ActionResult } from "@/lib/action-result";
import { businessCode, friendlyDbError } from "@/lib/db-errors";
import { signedEvidenceUrls } from "@/lib/evidence";
import { maxPairwiseDistance } from "@/lib/face/liveness";
import { logError } from "@/lib/log";
import { loadIdentityOverview } from "@/lib/pin/overview";
import type { PinState } from "@/lib/pin/state";

const descriptor = z.array(z.number().finite().min(-2).max(2)).length(128);

const enrollSchema = z.object({
  employeeId: z.uuid(),
  descriptors: z.array(descriptor).min(3).max(5),
  scores: z.array(z.number().min(0).max(1)).min(3).max(5),
  /** Personas que el administrador vio en pantalla y confirmó como DIFERENTES. */
  differentFrom: z.array(z.uuid()).max(20).optional(),
});

/** Máxima diferencia aceptada entre muestras del mismo enrolamiento. */
const ENROLL_MAX_SPREAD = 0.6;

/** Trabajador registrado cuyo rostro se parece al que se está registrando. */
export type SimilarWorker = {
  id: string;
  name: string;
  branchName: string;
  photoUrl: string | null;
  /** Distancia facial real (menor = más parecidos) y el límite a partir del cual se avisa. */
  distance: number;
  threshold: number;
  /** Ya se había confirmado antes que son personas diferentes. */
  authorizedBefore: boolean;
};
export type PinPerson = { id: string; name: string; pin: PinState; hasPin: boolean };
export type EnrollResult = ActionResult<{ warning?: string; pinPeople?: PinPerson[] }> & { similar?: SimilarWorker[] };

/** A quién se parece (misma sucursal), con su última foto del kiosco si existe. */
async function findSimilar(supabase: AdminSession["supabase"], employeeId: string, descriptors: number[][]): Promise<SimilarWorker[]> {
  const { data, error } = await supabase.rpc("admin_face_similar_candidates", { p_employee_id: employeeId, p_descriptors: descriptors });
  if (error || !data?.length) {
    if (error) logError("enrolar-parecidos", error);
    return [];
  }
  const photos = await Promise.all(
    data.map(async (d) => {
      const { data: last } = await supabase
        .from("attendance_events")
        .select("evidence_path")
        .eq("employee_id", d.employee_id)
        .not("evidence_path", "is", null)
        .order("occurred_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return last?.evidence_path ?? null;
    }),
  );
  const urls = await signedEvidenceUrls(photos.filter((p): p is string => Boolean(p)));
  return data.map((d, i) => ({
    id: d.employee_id,
    name: d.full_name,
    branchName: d.branch_name,
    photoUrl: photos[i] ? urls[photos[i]] ?? null : null,
    distance: d.distance,
    threshold: d.threshold,
    authorizedBefore: Boolean(d.authorized_at),
  }));
}

/**
 * Guarda SOLO los vectores (nunca fotos). La función de BD exige consentimiento vigente.
 * Si el rostro se parece al de otro trabajador de la sucursal, NO se guarda: se devuelve
 * `similar` para que el administrador compare. Solo si confirma que son personas diferentes
 * (`differentFrom`) se guarda, y únicamente para esas personas: si aparece otro parecido que
 * no vio en pantalla, se vuelve a preguntar. La cédula y demás datos únicos no se tocan aquí.
 */
export async function enrollFaceAction(input: unknown): Promise<EnrollResult> {
  try {
    const { supabase } = await requireAdminSession();
    const parsed = enrollSchema.safeParse(input);
    if (!parsed.success || parsed.data.scores.length !== parsed.data.descriptors.length) {
      return { ok: false, error: "Muestras inválidas. Repite la captura." };
    }
    const { employeeId, descriptors, scores, differentFrom } = parsed.data;
    if (maxPairwiseDistance(descriptors) > ENROLL_MAX_SPREAD) {
      return { ok: false, error: "Las muestras no parecen de la misma persona. Repite la captura." };
    }
    const { data, error } = differentFrom?.length
      ? await supabase.rpc("admin_enroll_face_authorized", {
          p_employee_id: employeeId,
          p_descriptors: descriptors,
          p_scores: scores,
          p_different_from: differentFrom,
        })
      : await supabase.rpc("admin_enroll_face", { p_employee_id: employeeId, p_descriptors: descriptors, p_scores: scores });
    if (error) {
      const message = friendlyDbError(error, "No se pudo guardar el enrolamiento.");
      if (businessCode(error) !== "CARA_DUPLICADA") return { ok: false, error: message };
      const similar = await findSimilar(supabase, employeeId, descriptors);
      return similar.length ? { ok: false, error: message, similar } : { ok: false, error: message };
    }
    revalidatePath(`/dashboard/empleados/${employeeId}`);
    revalidatePath("/dashboard/empleados");
    revalidatePath("/dashboard/configuracion-asistencia");

    // Los duplicados solo se revisan dentro de la MISMA sucursal. Si se parece a alguien
    // de la otra sucursal, se guarda igual y solo se avisa.
    let warning: string | undefined;
    const { data: lookalike, error: lErr } = await supabase.rpc("admin_face_other_branch_lookalike", {
      p_employee_id: employeeId,
    });
    if (lErr) logError("enrolar-parecido", lErr);
    const other = lookalike?.[0];
    if (other) {
      warning = `Aviso: este rostro se parece al de ${other.full_name} (${other.branch_name ?? "otra sucursal"}). Se guardó igual porque es de otra sucursal; verifica que no sea la misma persona.`;
    }

    // Segunda ventana: ofrecer el PIN a las personas involucradas (con su estado actual).
    let pinPeople: PinPerson[] | undefined;
    if (differentFrom?.length) {
      const ids = [employeeId, ...differentFrom];
      const all = await loadIdentityOverview();
      pinPeople = ids
        .map((id) => all?.find((w) => w.id === id))
        .filter((w) => w !== undefined)
        .map((w) => ({ id: w.id, name: w.name, pin: w.pin, hasPin: w.hasPin }));
    }
    return { ok: true, message: `Rostro enrolado con ${data} muestras.`, data: { warning, pinPeople } };
  } catch (e) {
    if (e instanceof UnauthorizedError) return { ok: false, error: "Tu sesión expiró. Vuelve a ingresar." };
    logError("enrolar", e);
    return { ok: false, error: "Ocurrió un error inesperado." };
  }
}
