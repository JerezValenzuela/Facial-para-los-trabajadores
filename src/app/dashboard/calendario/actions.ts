"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { requireAdminSession, UnauthorizedError } from "@/lib/auth";
import { type ActionResult, zodFieldErrors } from "@/lib/action-result";
import { calendarEntrySchema, toCalendarRow, type CalendarEntryInput } from "@/lib/attendance/calendar-schema";
import { isMissingTable } from "@/lib/attendance/jornada-data";
import { logError } from "@/lib/log";

const PENDING = "El calendario laboral todavía no está activado en la base de datos (falta aplicar la migración).";

/**
 * Crea o edita un día del calendario laboral. Solo administradores: se verifica la
 * sesión aquí y la base de datos lo vuelve a exigir con RLS (is_admin()). Queda
 * registrado quién y cuándo (config_audit + created_by/updated_by).
 */
export async function saveCalendarEntryAction(input: CalendarEntryInput): Promise<ActionResult<{ id: string }>> {
  try {
    const { supabase } = await requireAdminSession();
    const parsed = calendarEntrySchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "Revisa los campos marcados.", fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const db = supabase as unknown as SupabaseClient;

    // Mismo día y mismo alcance ya activo → aviso claro (la BD también lo impide con un índice único).
    if (v.active) {
      let q = db.from("work_calendar").select("id, name").eq("work_date", v.date).eq("active", true);
      q = v.branchId ? q.eq("branch_id", v.branchId) : q.is("branch_id", null);
      const { data: same, error: sameErr } = await q;
      if (sameErr) return { ok: false, error: isMissingTable(sameErr) ? PENDING : "No se pudo guardar." };
      const other = (same ?? []).find((s) => s.id !== v.id);
      if (other) {
        return {
          ok: false,
          error: `Ya hay un día activo para esa fecha y sucursal («${other.name}»). Desactívalo o edítalo.`,
          fieldErrors: { date: "Fecha ocupada para esa sucursal." },
        };
      }
    }

    // Si eligen trabajadores, deben existir y estar activos.
    if (v.staff.length) {
      const { data: emps } = await db.from("employees").select("id").in("id", v.staff).eq("active", true);
      if ((emps ?? []).length !== v.staff.length) return { ok: false, error: "Hay trabajadores no válidos en la selección.", fieldErrors: { staff: "Selección no válida." } };
    }

    const row = toCalendarRow(v);
    let id = v.id ?? null;
    if (id) {
      const { error } = await db.from("work_calendar").update(row).eq("id", id);
      if (error) throw error;
    } else {
      const { data, error } = await db.from("work_calendar").insert(row).select("id").single();
      if (error) throw error;
      id = data.id as string;
    }
    // Personal seleccionado: se reemplaza la lista de ese día.
    const { error: delErr } = await db.from("work_calendar_staff").delete().eq("calendar_id", id);
    if (delErr) throw delErr;
    if (v.staff.length) {
      const { error: insErr } = await db.from("work_calendar_staff").insert(v.staff.map((employee_id) => ({ calendar_id: id, employee_id })));
      if (insErr) throw insErr;
    }
    revalidatePath("/dashboard/calendario");
    revalidatePath("/dashboard");
    return { ok: true, message: "Guardado.", data: { id: id! } };
  } catch (e) {
    if (e instanceof UnauthorizedError) return { ok: false, error: "No tienes permisos para esta acción." };
    const err = e as { code?: string; message?: string };
    if (isMissingTable(err)) return { ok: false, error: PENDING };
    if (err.code === "23505") return { ok: false, error: "Ya hay un día activo para esa fecha y sucursal." };
    logError("calendario-guardar", e);
    return { ok: false, error: "No se pudo guardar el día." };
  }
}

/** Activa o desactiva un día (nunca se borra: queda el historial). */
export async function setCalendarEntryActiveAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const { supabase } = await requireAdminSession();
    if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Día no válido." };
    const db = supabase as unknown as SupabaseClient;
    const { error } = await db.from("work_calendar").update({ active }).eq("id", id);
    if (error) throw error;
    revalidatePath("/dashboard/calendario");
    revalidatePath("/dashboard");
    return { ok: true, message: active ? "Activado." : "Desactivado." };
  } catch (e) {
    if (e instanceof UnauthorizedError) return { ok: false, error: "No tienes permisos para esta acción." };
    const err = e as { code?: string; message?: string };
    if (isMissingTable(err)) return { ok: false, error: PENDING };
    if (err.code === "23505") return { ok: false, error: "Ya hay otro día activo para esa fecha y sucursal." };
    logError("calendario-activar", e);
    return { ok: false, error: "No se pudo cambiar el estado." };
  }
}
