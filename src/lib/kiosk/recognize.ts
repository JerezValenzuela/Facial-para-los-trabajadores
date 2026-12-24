import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { decideIdentity, type FaceCandidate, type IdentityDecision } from "@/lib/face/decision";
import { meanDescriptor } from "@/lib/face/liveness";
import { logError } from "@/lib/log";

/** Función o tabla ausente: la migración 0022 no está aplicada (o se revirtió). */
const MISSING = new Set(["PGRST202", "42883", "42P01", "42703"]);

/**
 * Compara el rostro con los trabajadores de la sucursal (en Postgres) y decide quién es.
 * Sin la migración del PIN usa la función anterior y se comporta exactamente como antes.
 */
export async function recognizeFace(
  db: SupabaseClient<Database>,
  input: { descriptors: number[][]; branchId: string | null; extraEmployeeIds: string[]; threshold: number },
): Promise<IdentityDecision | null> {
  const mean = JSON.stringify(meanDescriptor(input.descriptors));
  const scope = {
    ...(input.branchId ? { p_branch_id: input.branchId } : {}),
    ...(input.extraEmployeeIds.length ? { p_extra_employee_ids: input.extraEmployeeIds } : {}),
  };
  const { data, error } = await db.rpc("kiosk_identify_face", {
    p_descriptor: mean,
    p_frames: input.descriptors,
    p_limit: 3,
    ...scope,
  });
  if (!error) return decideIdentity(data ?? [], input.threshold);
  if (!error.code || !MISSING.has(error.code)) {
    logError("kiosk-identificar", error);
    return null;
  }

  const legacy = await db.rpc("kiosk_match_face", { p_descriptor: mean, p_limit: 3, ...scope });
  if (legacy.error) {
    logError("kiosk-match", legacy.error);
    return null;
  }
  const rows: FaceCandidate[] = (legacy.data ?? []).map((m) => ({
    employee_id: m.employee_id,
    full_name: m.full_name,
    distance: m.distance,
    frame_distances: [],
    similar_to: [],
    pin_ready: false,
    pin_locked: false,
  }));
  return decideIdentity(rows, input.threshold);
}
