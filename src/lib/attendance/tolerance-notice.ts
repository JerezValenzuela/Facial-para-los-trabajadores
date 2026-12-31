/**
 * Aviso de la tolerancia de entrada de inicio de año: 7 minutos el 1, 2 y 3 de enero
 * de 2027 y 3 minutos desde el 4 (el cálculo sale de la tabla tolerance_periods).
 * El kiosco lo muestra al reconocer a la persona, antes de los botones, y SOLO los
 * días de `showOn` (fecha de Ecuador). Desde el 04/01/2027 ya no aparece.
 */
export type ToleranceNotice = {
  /** La anterior. No se dibuja: la usa una pestaña que siga abierta con la versión previa. */
  from: number;
  /** La que vale hoy. */
  to: number;
  /** La que empieza el 4 de enero. */
  next: number;
};

/** Segundos que dura el aviso; al terminar aparecen los botones para marcar. */
export const TOLERANCE_NOTICE_SECONDS = 4;

export const TOLERANCE_CHANGE = {
  from: 5,
  to: 7,
  next: 3,
  showOn: ["2027-01-01", "2027-01-02", "2027-01-03"],
} as const;

/** Aviso que toca mostrar en `today` (YYYY-MM-DD), o null si ese día no va. */
export function toleranceNoticeFor(today: string): ToleranceNotice | null {
  return (TOLERANCE_CHANGE.showOn as readonly string[]).includes(today)
    ? { from: TOLERANCE_CHANGE.from, to: TOLERANCE_CHANGE.to, next: TOLERANCE_CHANGE.next }
    : null;
}
