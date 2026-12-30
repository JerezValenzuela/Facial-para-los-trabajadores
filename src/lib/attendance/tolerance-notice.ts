/**
 * Aviso del cambio de tolerancia de entrada (5 → 3 minutos desde el 01/01/2027).
 * El kiosco lo muestra al reconocer a la persona, antes de los botones, y SOLO los
 * días de `showOn` (fecha de Ecuador). Desde el 03/01/2027 ya no aparece.
 */
export type ToleranceNotice = { from: number; to: number };

/** Segundos que dura el aviso; al terminar aparecen los botones para marcar. */
export const TOLERANCE_NOTICE_SECONDS = 4;

export const TOLERANCE_CHANGE = {
  from: 5,
  to: 3,
  showOn: ["2027-01-01", "2027-01-02"],
} as const;

/** Aviso que toca mostrar en `today` (YYYY-MM-DD), o null si ese día no va. */
export function toleranceNoticeFor(today: string): ToleranceNotice | null {
  return (TOLERANCE_CHANGE.showOn as readonly string[]).includes(today)
    ? { from: TOLERANCE_CHANGE.from, to: TOLERANCE_CHANGE.to }
    : null;
}
