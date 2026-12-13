"use server";

import { revalidatePath } from "next/cache";
import { type ActionResult, zodFieldErrors } from "@/lib/action-result";
import { calendarEntrySchema, findConflict, toCalendarEntry, type CalendarEntryInput } from "@/lib/attendance/calendar-schema";
import { clearDemoOverrides, DEMO_MAX_CHANGES, readDemoOverrides, writeDemoOverrides } from "@/lib/demo/calendar-cookie";
import { demoCalendar } from "@/lib/demo/data";
import { isDemoEnabled } from "@/lib/demo/enabled";

/** Guarda un día en la DEMOSTRACIÓN (cookie del navegador; nunca en la base de datos). */
export async function saveDemoCalendarEntryAction(input: CalendarEntryInput): Promise<ActionResult<{ id: string }>> {
  if (!isDemoEnabled()) return { ok: false, error: "La demostración no está disponible." };
  // Los ids de la demo no son UUID: se validan aparte.
  const parsed = calendarEntrySchema.safeParse({ ...input, id: null });
  if (!parsed.success) return { ok: false, error: "Revisa los campos marcados.", fieldErrors: zodFieldErrors(parsed.error) };
  const overrides = await readDemoOverrides();
  const all = demoCalendar(overrides);
  const known = all.find((c) => c.id === (input.id ?? ""));
  const entryId = known ? known.id : `demo-${Date.now().toString(36)}`;
  const conflict = findConflict(all, { ...parsed.data, id: entryId });
  if (conflict) {
    return { ok: false, error: `Ya hay un día activo para esa fecha y sucursal («${conflict.name}»). Desactívalo o edítalo.`, fieldErrors: { date: "Fecha ocupada." } };
  }
  const next = [...overrides.filter((o) => o.id !== entryId), toCalendarEntry(parsed.data, entryId)];
  if (next.length > DEMO_MAX_CHANGES) return { ok: false, error: `La demostración guarda hasta ${DEMO_MAX_CHANGES} cambios. Usa «Restablecer demostración».` };
  await writeDemoOverrides(next);
  revalidatePath("/demo", "layout");
  return { ok: true, message: "Guardado (solo en esta demostración).", data: { id: entryId } };
}

export async function toggleDemoCalendarEntryAction(id: string, active: boolean): Promise<ActionResult> {
  if (!isDemoEnabled()) return { ok: false, error: "La demostración no está disponible." };
  const overrides = await readDemoOverrides();
  const all = demoCalendar(overrides);
  const entry = all.find((c) => c.id === id);
  if (!entry) return { ok: false, error: "Día no encontrado." };
  const updated = { ...entry, active };
  if (active && all.some((c) => c.id !== id && c.active && c.date === entry.date && c.branchId === entry.branchId)) {
    return { ok: false, error: "Ya hay otro día activo para esa fecha y sucursal." };
  }
  const next = [...overrides.filter((o) => o.id !== id), updated];
  if (next.length > DEMO_MAX_CHANGES) return { ok: false, error: `La demostración guarda hasta ${DEMO_MAX_CHANGES} cambios.` };
  await writeDemoOverrides(next);
  revalidatePath("/demo", "layout");
  return { ok: true };
}

export async function resetDemoAction(): Promise<void> {
  if (!isDemoEnabled()) return;
  await clearDemoOverrides();
  revalidatePath("/demo", "layout");
}
