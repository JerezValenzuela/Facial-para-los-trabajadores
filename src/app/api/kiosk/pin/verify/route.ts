import { NextResponse } from "next/server";
import { businessCode, friendlyDbError } from "@/lib/db-errors";
import { kioskError, kioskGuard, logFailedAttempt, readJsonBody } from "@/lib/kiosk/guard";
import { pinVerifyBodySchema } from "@/lib/kiosk/schemas";
import { findPinOwner, pinAvailable } from "@/lib/pin/hash";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logError } from "@/lib/log";

/** Errores que terminan la confirmación (el kiosco vuelve al inicio). */
const FINAL = new Set(["PIN_BLOQUEADO", "PIN_SESION_INVALIDA", "PIN_SESION_VENCIDA", "PIN_NO_DISPONIBLE"]);

/**
 * Valida el PIN en el servidor. Solo se compara con los candidatos faciales de ESTA sesión:
 * el PIN correcto de cualquier otra persona cuenta como incorrecto.
 * Aún no identifica a nadie: falta la foto obligatoria (/api/kiosk/pin/photo).
 */
export async function POST(req: Request) {
  const parsed = pinVerifyBodySchema.safeParse(await readJsonBody(req, 4_000));
  const g = await kioskGuard(req, {
    route: "pin-verify",
    perMinute: 12,
    device: parsed.success ? parsed.data.device : undefined,
    devBranchCode: parsed.success ? parsed.data.branchCode : undefined,
  });
  if (!g.ok) return g.response;
  if (!parsed.success) return kioskError(400, "datos_invalidos", "Escribe los cuatro números de tu PIN.");
  const { ctx } = g;
  const { session, pin } = parsed.data;
  if (!pinAvailable()) return kioskError(503, "pin_no_disponible", friendlyDbError({ message: "PIN_NO_DISPONIBLE" }));
  const db = supabaseAdmin();

  const fail = async (error: Parameters<typeof businessCode>[0]) => {
    const code = businessCode(error);
    if (!code || !FINAL.has(code)) logError("kiosk-pin", error);
    return kioskError(code ? 409 : 503, (code ?? "servicio").toLowerCase(), friendlyDbError(error, "Servicio no disponible. Intenta en un momento."));
  };

  // 1) Reserva atómica del intento (máximo 3 por sesión, aunque lleguen en paralelo).
  const { data: rows, error } = await db.rpc("kiosk_pin_take_attempt", { p_session_id: session, p_ip: ctx.ip, p_user_agent: ctx.userAgent });
  if (error) return fail(error);

  // 2) Comparación en el servidor. 3) Resultado: reinicia o suma los intentos.
  const owner = await findPinOwner(rows ?? [], pin);
  const { data: result, error: settleError } = await db.rpc("kiosk_pin_settle", {
    p_session_id: session,
    ...(owner ? { p_employee_id: owner.employee_id, p_pin_hash: owner.pin_hash } : {}),
  });
  if (settleError) return fail(settleError);
  if (owner) return NextResponse.json({ ok: true });

  const { restantes = 0, bloqueado = false } = (result ?? {}) as { restantes?: number; bloqueado?: boolean };
  // Queda registrado para el administrador, sin el PIN escrito.
  await logFailedAttempt({
    reason: "ambiguedad",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    branchId: ctx.branchId,
    details: { motivo: bloqueado ? "pin_bloqueado_5_min" : "pin_incorrecto", intentos_restantes: restantes },
  });
  if (restantes <= 0) return kioskError(409, "pin_bloqueado", friendlyDbError({ message: "PIN_BLOQUEADO" }));
  return kioskError(401, "pin_incorrecto", `PIN incorrecto. Te ${restantes === 1 ? "queda 1 intento" : `quedan ${restantes} intentos`}.`, {
    remaining: restantes,
  });
}
