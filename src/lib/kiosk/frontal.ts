/**
 * IDENTIFICACIÓN DE FRENTE (solo en las sucursales de la lista, hoy Pucará).
 *
 * En estas sucursales el trabajador solo mira de frente a la cámara: no hay reto de
 * giros de cabeza. Una vez reconocido, ve "Hola, nombre. ¿Qué vas a hacer?" y los
 * botones de siempre; la marcación se guarda SOLO al pulsar un botón.
 * El resto de sucursales siguen con la prueba de vida (giros) y luego los botones.
 */
export const FRONTAL_BRANCH_CODES: readonly string[] = ["pucara"];

export function isFrontalBranch(code: string | null | undefined): boolean {
  return !!code && FRONTAL_BRANCH_CODES.includes(code);
}
