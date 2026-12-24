"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdminSession, UnauthorizedError } from "@/lib/auth";
import type { ActionResult } from "@/lib/action-result";
import { businessCode, friendlyDbError } from "@/lib/db-errors";
import { logError } from "@/lib/log";
import { findPinOwner, hashPin, newSetupToken, PIN_RE, pinAvailable, setupTokenHash } from "@/lib/pin/hash";
import { rateLimit } from "@/lib/security/rate-limit";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { uuid } from "@/lib/validation";

/**
 * Administración del PIN de respaldo. Cada acción valida la sesión de administrador en el
 * servidor y la base de datos vuelve a exigirla (pin_admin_guard). El PIN llega aquí, se
 * convierte en hash y se olvida: nunca se guarda, se registra en logs ni se devuelve.
 */
const PATH = "/dashboard/configuracion-asistencia";
const NO_KEY = "Falta configurar la clave del PIN en el servidor (PIN_PEPPER). Mientras tanto el PIN no se puede usar.";

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof UnauthorizedError) return { ok: false, error: "Tu sesión expiró. Vuelve a ingresar." };
  logError("pin-admin", e);
  return { ok: false, error: "Ocurrió un error inesperado." };
}

export async function setPinEnabledAction(employeeId: string, enabled: boolean): Promise<ActionResult<{ hasPin: boolean }>> {
  try {
    const { user } = await requireAdminSession();
    if (!uuid.safeParse(employeeId).success || typeof enabled !== "boolean") return { ok: false, error: "Datos inválidos." };
    if (enabled && !pinAvailable()) return { ok: false, error: NO_KEY };
    const { data, error } = await supabaseAdmin().rpc("admin_pin_set_enabled", {
      p_employee_id: employeeId,
      p_enabled: enabled,
      p_actor_id: user.id,
    });
    if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar el PIN.") };
    revalidatePath(PATH);
    return { ok: true, data: { hasPin: Boolean(data) }, message: enabled ? "PIN activado." : "PIN desactivado." };
  } catch (e) {
    return fail(e);
  }
}

/** Autorización individual, de un solo uso y con 10 minutos de validez, para que el trabajador cree su PIN. */
export async function startPinSetupAction(employeeId: string): Promise<ActionResult<{ token: string }>> {
  try {
    const { user } = await requireAdminSession();
    if (!uuid.safeParse(employeeId).success) return { ok: false, error: "Datos inválidos." };
    if (!pinAvailable()) return { ok: false, error: NO_KEY };
    const { token, hash } = newSetupToken();
    const { error } = await supabaseAdmin().rpc("admin_pin_start_setup", {
      p_employee_id: employeeId,
      p_actor_id: user.id,
      p_setup_hash: hash,
    });
    if (error) return { ok: false, error: friendlyDbError(error, "No se pudo iniciar la creación del PIN.") };
    return { ok: true, data: { token } };
  } catch (e) {
    return fail(e);
  }
}

const saveSchema = z.object({
  employeeId: uuid,
  pin: z.string().regex(PIN_RE),
  confirm: z.string().regex(PIN_RE),
  /** Con autorización = lo crea el trabajador; sin ella = lo cambia el administrador. */
  token: z.string().min(20).max(64).optional(),
});

export async function savePinAction(input: unknown): Promise<ActionResult> {
  try {
    const { user } = await requireAdminSession();
    const parsed = saveSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "El PIN debe tener exactamente cuatro números." };
    const { employeeId, pin, confirm, token } = parsed.data;
    if (pin !== confirm) return { ok: false, error: "Los dos códigos no coinciden. Vuelve a intentarlo." };
    if (!pinAvailable()) return { ok: false, error: NO_KEY };
    // Evita usar esta pantalla para averiguar qué PIN ya existen en la sucursal.
    const rl = await rateLimit(`pin-guardar:${user.id}:${employeeId}`, 600, 10);
    if (!rl.allowed) return { ok: false, error: "Demasiados intentos. Espera unos minutos." };

    const db = supabaseAdmin();
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: others, error: listError } = await db.rpc("admin_pin_branch_hashes", { p_employee_id: employeeId });
      if (listError) return { ok: false, error: friendlyDbError(listError, "No se pudo guardar el PIN.") };
      const taken = await isTaken(others ?? [], pin);
      if (taken) return { ok: false, error: "Ese PIN no se puede usar en esta sucursal. Elige otro." };
      const { error } = await db.rpc("admin_pin_store", {
        p_employee_id: employeeId,
        p_actor_id: user.id,
        p_pin_hash: await hashPin(employeeId, pin),
        p_checked: (others ?? []).map((o) => o.pin_hash),
        ...(token ? { p_setup_hash: setupTokenHash(token) } : {}),
      });
      if (!error) {
        revalidatePath(PATH);
        return { ok: true, message: "PIN guardado." };
      }
      if (businessCode(error) !== "PIN_CONCURRENTE") return { ok: false, error: friendlyDbError(error, "No se pudo guardar el PIN.") };
    }
    return { ok: false, error: friendlyDbError({ message: "PIN_CONCURRENTE" }) };
  } catch (e) {
    return fail(e);
  }
}

/** ¿Alguien más de la sucursal ya tiene este PIN (activo o conservado)? Una persona a la vez: findPinOwner exige coincidencia única. */
async function isTaken(rows: { employee_id: string; pin_hash: string }[], pin: string): Promise<boolean> {
  const hits = await Promise.all(rows.map((r) => findPinOwner([r], pin)));
  return hits.some(Boolean);
}

export async function resetPinAction(employeeId: string): Promise<ActionResult> {
  try {
    const { user } = await requireAdminSession();
    if (!uuid.safeParse(employeeId).success) return { ok: false, error: "Datos inválidos." };
    const { error } = await supabaseAdmin().rpc("admin_pin_reset", { p_employee_id: employeeId, p_actor_id: user.id });
    if (error) return { ok: false, error: friendlyDbError(error, "No se pudo restablecer el PIN.") };
    revalidatePath(PATH);
    return { ok: true, message: "PIN anterior invalidado. Falta crear el nuevo." };
  } catch (e) {
    return fail(e);
  }
}

export async function unlockPinAction(employeeId: string): Promise<ActionResult> {
  try {
    const { user } = await requireAdminSession();
    if (!uuid.safeParse(employeeId).success) return { ok: false, error: "Datos inválidos." };
    const { error } = await supabaseAdmin().rpc("admin_pin_unlock", { p_employee_id: employeeId, p_actor_id: user.id });
    if (error) return { ok: false, error: friendlyDbError(error, "No se pudo desbloquear el PIN.") };
    revalidatePath(PATH);
    return { ok: true, message: "PIN desbloqueado." };
  } catch (e) {
    return fail(e);
  }
}
