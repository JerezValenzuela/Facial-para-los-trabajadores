import "server-only";
import type { IdentityDecision } from "@/lib/face/decision";
import { meanDescriptor } from "@/lib/face/liveness";
import { kioskError, type KioskContext } from "@/lib/kiosk/guard";
import { pinAvailable } from "@/lib/pin/hash";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logError } from "@/lib/log";

type Ambiguous = Extract<IdentityDecision, { kind: "ambiguous" }>;

export const AMBIGUOUS_MESSAGE = "No pudimos identificarte con certeza. Intenta de nuevo con mejor iluminación.";
/** Ni las capturas extra ni el PIN pudieron resolverlo: nunca se asigna a nadie por descarte. */
export const UNRESOLVED_MESSAGE = "No pudimos identificarte con certeza. Intenta de nuevo; si vuelve a pasar, avisa al administrador.";
export const LOCKED_MESSAGE =
  "No pudimos identificarte con certeza y el PIN está en pausa por varios intentos. Espera unos minutos, intenta de nuevo con tu rostro o avisa al administrador.";

/** Tiempo total para completar la confirmación (el kiosco además cancela por inactividad). */
export const PIN_SESSION_TTL_MS = 90_000;

/**
 * Rostro ambiguo: nunca se elige a nadie. Si alguno tiene PIN (o son personas parecidas y
 * conviene tomar más capturas), abre una sesión corta ligada a ESTOS candidatos, a este equipo
 * y a esta sucursal. El navegador solo recibe un identificador: ni nombres ni distancias.
 * Los kioscos con la versión anterior abierta ven el mismo mensaje de siempre.
 */
export async function respondAmbiguous(input: {
  ctx: KioskContext;
  challengeId: string;
  branchId: string | null;
  decision: Ambiguous;
  descriptors: number[][];
}) {
  const { ctx, decision } = input;
  const pinReady = decision.candidates.some((c) => c.pin_ready) && pinAvailable();
  if (!pinReady && !decision.similar) {
    const locked = decision.candidates.some((c) => c.pin_locked);
    return kioskError(409, "ambiguo", locked ? LOCKED_MESSAGE : AMBIGUOUS_MESSAGE);
  }
  const db = supabaseAdmin();
  // Rostros temporales de confirmaciones abandonadas (navegador cerrado): se vacían aquí mismo.
  const { error: oldError } = await db
    .from("kiosk_pin_sessions")
    .update({ descriptor: null })
    .lt("expires_at", new Date().toISOString())
    .not("descriptor", "is", null);
  if (oldError) logError("kiosk-pin-vencidas", oldError);
  const { data, error } = await db
    .from("kiosk_pin_sessions")
    .insert({
      challenge_id: input.challengeId,
      branch_id: input.branchId,
      ip: ctx.ip,
      user_agent: ctx.userAgent,
      candidate_ids: decision.candidates.map((c) => c.employee_id),
      candidate_distances: decision.candidates.map((c) => c.distance),
      descriptor: JSON.stringify(meanDescriptor(input.descriptors)),
      expires_at: new Date(Date.now() + PIN_SESSION_TTL_MS).toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) {
    logError("kiosk-pin-sesion", error);
    return kioskError(409, "ambiguo", AMBIGUOUS_MESSAGE);
  }
  return kioskError(409, "ambiguo", AMBIGUOUS_MESSAGE, { pin: { session: data.id } });
}
