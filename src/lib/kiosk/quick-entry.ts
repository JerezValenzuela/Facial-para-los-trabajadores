/**
 * ENTRADA AUTOMÁTICA (solo en las sucursales de la lista).
 *
 * En estas sucursales, la PRIMERA marcación del día (Entrar) se registra sola en cuanto
 * el rostro coincide con un empleado de la sucursal: sin giros de cabeza ni botón.
 * Las demás marcaciones (salir a almorzar, regresar, salir) y el resto de sucursales
 * siguen con la prueba de vida y los botones de siempre.
 */
export const QUICK_ENTRY_BRANCH_CODES: readonly string[] = ["pucara"];

export function isQuickEntryBranch(code: string | null | undefined): boolean {
  return !!code && QUICK_ENTRY_BRANCH_CODES.includes(code);
}

export type QuickEntryStatus = {
  day_complete: boolean;
  next_event: string | null;
  seconds_since_last: number | null;
};

/**
 * Qué hacer con un empleado ya reconocido de frente:
 *  - "mark_entry": todavía no marcó nada hoy → se registra la entrada.
 *  - "cooldown": acaba de marcar (sigue frente a la cámara) → no se registra nada.
 *  - "needs_liveness": le toca otra marcación → flujo normal con prueba de vida.
 */
export function quickEntryDecision(
  status: QuickEntryStatus,
  cooldownSeconds: number,
): "mark_entry" | "cooldown" | "needs_liveness" {
  if (status.seconds_since_last !== null && status.seconds_since_last < cooldownSeconds) return "cooldown";
  if (!status.day_complete && status.next_event === "ENTRADA") return "mark_entry";
  return "needs_liveness";
}
