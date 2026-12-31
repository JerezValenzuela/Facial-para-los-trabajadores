/** Punto de la pantalla, en píxeles. */
export interface Point {
  x: number;
  y: number;
}

/** El borde se deja libre: ahí el teléfono usa el mismo movimiento para volver atrás. */
const EDGE = 24;
/** Hasta aquí el dedo apenas tembló: todavía no se sabe hacia dónde va. */
const SLOP = 10;
/** Recorrido que ya cuenta como deslizar. */
const DISTANCE = 60;

export const startsAtEdge = (x: number, width: number) => x < EDGE || x > width - EDGE;

/** Qué hacer con el dedo: abrir el menú, olvidarse de este toque o seguir mirando. */
export function swipeStep(from: Point, to: Point): "open" | "cancel" | "wait" {
  const right = to.x - from.x;
  const vertical = Math.abs(to.y - from.y);
  if (Math.max(Math.abs(right), vertical) < SLOP) return "wait";
  if (right < vertical * 1.2) return "cancel";
  return right >= DISTANCE ? "open" : "wait";
}
