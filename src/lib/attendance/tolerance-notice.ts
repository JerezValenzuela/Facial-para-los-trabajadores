/**
 * Aviso de la tolerancia de entrada de inicio de año: 7 minutos el 1, 2 y 3 de enero
 * de 2027 y 3 minutos desde el 4 (el cálculo sale de la tabla tolerance_periods).
 * El kiosco lo muestra al reconocer a la persona, antes de los botones, y SOLO los
 * días de `showOn` (fecha de Ecuador). Desde el 04/01/2027 ya no aparece.
 * El 31/12/2026 sale por adelantado (`earlyOn`), solo a quien le toca marcar la
 * salida o el regreso del almuerzo; ese día la tolerancia no cambia.
 */
import type { AttendanceEventType } from "./events";

export type ToleranceNotice = {
  /** La anterior. No se dibuja: la usa una pestaña que siga abierta con la versión previa. */
  from: number;
  /** La que vale hoy. */
  to: number;
  /** La que empieza el 4 de enero. */
  next: number;
  /** Aviso previo del 31 de diciembre: los 7 minutos todavía no valen hoy. */
  early?: boolean;
};

/** Segundos que dura el aviso; al terminar aparecen los botones para marcar. */
export const TOLERANCE_NOTICE_SECONDS = 4;

export const TOLERANCE_CHANGE = {
  from: 5,
  to: 7,
  next: 3,
  earlyOn: "2026-12-31",
  showOn: ["2027-01-01", "2027-01-02", "2027-01-03"],
} as const;

/** Aviso que toca mostrar en `today` (YYYY-MM-DD) según lo que va a marcar, o null si no va. */
export function toleranceNoticeFor(
  today: string,
  suggested: AttendanceEventType | null = null,
): ToleranceNotice | null {
  const { from, to, next } = TOLERANCE_CHANGE;
  if (today === TOLERANCE_CHANGE.earlyOn) {
    return suggested === "SALIDA_ALMUERZO" || suggested === "REGRESO_ALMUERZO" ? { from, to, next, early: true } : null;
  }
  return (TOLERANCE_CHANGE.showOn as readonly string[]).includes(today)
    ? { from, to, next }
    : null;
}
