import { z } from "zod";
import { isValidDateStr } from "@/lib/time";
import { ATTENDANCE_MODES, DAY_KINDS, type CalendarEntry } from "./jornada";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validación de un día del calendario laboral (servidor). El cliente nunca decide
 * horarios ni obligaciones: todo lo que llega se valida aquí y otra vez en la BD
 * (restricciones CHECK y RLS de administrador).
 */
export const calendarEntrySchema = z
  .object({
    id: z.string().regex(UUID).nullable().optional(),
    date: z.string().refine(isValidDateStr, "Fecha no válida."),
    name: z.string().trim().min(2, "Escribe un nombre (mín. 2 letras).").max(80, "Máximo 80 caracteres."),
    kind: z.enum(DAY_KINDS),
    branchId: z.string().regex(UUID, "Sucursal no válida.").nullable(),
    entryTime: z.string().regex(TIME, "Hora no válida (HH:MM).").nullable(),
    exitTime: z.string().regex(TIME, "Hora no válida (HH:MM).").nullable(),
    lunchEnabled: z.boolean(),
    lunchMinutes: z.number().int().min(0).max(180).nullable(),
    toleranceMinutes: z.number().int().min(0, "Mínimo 0.").max(60, "Máximo 60.").nullable(),
    mode: z.enum(ATTENDANCE_MODES),
    notes: z.string().trim().max(500, "Máximo 500 caracteres.").nullable(),
    active: z.boolean(),
    staff: z.array(z.string().regex(UUID)).max(200),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "cerrado") return;
    if (!v.entryTime) ctx.addIssue({ code: "custom", path: ["entryTime"], message: "Indica la hora de entrada." });
    if (!v.exitTime) ctx.addIssue({ code: "custom", path: ["exitTime"], message: "Indica la hora de salida." });
    if (v.entryTime && v.exitTime && v.exitTime <= v.entryTime) {
      ctx.addIssue({ code: "custom", path: ["exitTime"], message: "La salida debe ser después de la entrada." });
    }
    if (v.lunchEnabled && (v.lunchMinutes === null || v.lunchMinutes < 1)) {
      ctx.addIssue({ code: "custom", path: ["lunchMinutes"], message: "Indica cuántos minutos de almuerzo." });
    }
    if (v.mode === "seleccionado" && v.staff.length === 0) {
      ctx.addIssue({ code: "custom", path: ["staff"], message: "Elige al menos un trabajador." });
    }
  })
  .transform((v) => {
    const closed = v.kind === "cerrado";
    return {
      ...v,
      entryTime: closed ? null : v.entryTime,
      exitTime: closed ? null : v.exitTime,
      lunchEnabled: closed ? false : v.lunchEnabled,
      lunchMinutes: closed || !v.lunchEnabled ? null : v.lunchMinutes,
      toleranceMinutes: closed ? null : v.toleranceMinutes,
      staff: v.mode === "seleccionado" ? [...new Set(v.staff)] : [],
      notes: v.notes || null,
    };
  });

export type CalendarEntryInput = z.input<typeof calendarEntrySchema>;
export type CalendarEntryValid = z.output<typeof calendarEntrySchema>;

/** Entrada del calendario → fila de work_calendar (sin staff). */
export function toCalendarRow(v: CalendarEntryValid) {
  return {
    work_date: v.date,
    branch_id: v.branchId,
    name: v.name,
    day_kind: v.kind,
    entry_time: v.entryTime,
    exit_time: v.exitTime,
    lunch_enabled: v.lunchEnabled,
    lunch_minutes: v.lunchMinutes,
    tolerance_minutes: v.toleranceMinutes,
    attendance_mode: v.mode,
    notes: v.notes,
    active: v.active,
  };
}

/** Entrada validada → CalendarEntry del motor (modo demo y pruebas). */
export function toCalendarEntry(v: CalendarEntryValid, id: string): CalendarEntry {
  return {
    id,
    date: v.date,
    branchId: v.branchId,
    name: v.name,
    kind: v.kind,
    entryTime: v.entryTime,
    exitTime: v.exitTime,
    lunchEnabled: v.lunchEnabled,
    lunchMinutes: v.lunchMinutes,
    toleranceMinutes: v.toleranceMinutes,
    mode: v.mode,
    notes: v.notes,
    active: v.active,
    staff: v.staff,
  };
}

/** ¿Hay otra entrada ACTIVA el mismo día y con el mismo alcance? (la BD también lo impide). */
export function findConflict(entries: CalendarEntry[], v: CalendarEntryValid): CalendarEntry | null {
  if (!v.active) return null;
  return entries.find((e) => e.active && e.date === v.date && e.branchId === v.branchId && e.id !== v.id) ?? null;
}
