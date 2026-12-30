/**
 * ¿Quién es? Decisión de identidad a partir de las distancias faciales (función PURA).
 *
 * Distancia = diferencia entre dos rostros (menor = más parecidos). El umbral es el de
 * Configuración (hoy 0,50) y NO se cambia aquí.
 *
 * REGLA GENERAL (trabajadores que no se parecen a nadie de su sucursal):
 *   nadie bajo el umbral → desconocido; una sola persona → es ella; dos o más → es la más
 *   cercana SOLO si le gana con claridad a cada una de las otras; si no, ambiguo.
 *
 * REGLA ESTRICTA entre personas PARECIDAS (sus rostros registrados están a menos del umbral
 * entre sí, o un administrador autorizó la pareja): la ventaja clara se exige SIEMPRE, aunque
 * la otra persona haya quedado sobre el umbral, porque la única bajo él podría ser la equivocada.
 *
 * Ventaja clara = al menos SIMILAR_MIN_MARGIN en el promedio Y en cada fotograma por separado.
 */

/**
 * Ventaja mínima (en distancia) sobre la otra persona.
 *
 * Medida con los 65 registros faciales reales (13 trabajadores, 24/12/2026), comparando cada
 * muestra contra las demás de su dueño y contra las de otros: en las parejas a menos de 0,50
 * la persona correcta siempre ganó por 0,105 o más (40 de 40), y en las 780 comparaciones
 * ninguna muestra quedó más cerca de otra persona que de su dueño (mínimo +0,031).
 * Con 0,10, para marcar a nombre de otra persona el error tendría que ser mayor que cualquier
 * cosa observada, en todos los fotogramas a la vez. Si las parejas reales son más parecidas
 * que las medidas, el efecto es pedir más veces el PIN, no confundirlas.
 *
 * Repetido el 30/12/2026 con todos los activos: en 910 comparaciones nadie quedó más cerca de
 * otra persona que de sí mismo, y ninguna otra persona ganó con esta ventaja.
 */
export const SIMILAR_MIN_MARGIN = 0.1;

export type FaceCandidate = {
  employee_id: string;
  full_name: string;
  distance: number;
  /** Distancia en cada fotograma (vacío = base sin la migración 0022). */
  frame_distances: number[];
  /** Personas con las que se confunde. */
  similar_to: string[];
  pin_ready: boolean;
  pin_locked: boolean;
};

export type IdentityDecision =
  | { kind: "unknown"; best: FaceCandidate | null }
  | { kind: "clear"; match: FaceCandidate }
  | {
      kind: "ambiguous";
      /** Quiénes podrían ser (el más cercano primero). Solo ellos pueden confirmar con PIN. */
      candidates: FaceCandidate[];
      /** true = hay personas parecidas entre sí (vale la pena tomar más capturas). */
      similar: boolean;
    };

/** Ventaja de `best` sobre `rival` en el promedio y en cada fotograma. */
function winsClearly(best: FaceCandidate, rival: FaceCandidate): boolean {
  if (rival.distance - best.distance < SIMILAR_MIN_MARGIN) return false;
  // Sin el detalle por fotograma no hay cómo comprobar la estabilidad: no es claro.
  if (!best.frame_distances.length || best.frame_distances.length !== rival.frame_distances.length) return false;
  return best.frame_distances.every((d, i) => rival.frame_distances[i] - d >= SIMILAR_MIN_MARGIN);
}

export function decideIdentity(all: FaceCandidate[], threshold: number): IdentityDecision {
  const list = [...all].sort((a, b) => a.distance - b.distance);
  const under = list.filter((c) => c.distance < threshold);
  if (!under.length) return { kind: "unknown", best: list[0] ?? null };

  const best = under[0];
  const isRival = (c: FaceCandidate) => c !== best && (best.similar_to.includes(c.employee_id) || c.similar_to.includes(best.employee_id));
  const rivals = list.filter(isRival);

  // Hay que ganarle con claridad a cada parecida y a cualquier otra que quedó bajo el umbral.
  const toBeat = list.filter((c) => c !== best && (isRival(c) || c.distance < threshold));
  if (toBeat.every((r) => winsClearly(best, r))) return { kind: "clear", match: best };

  return {
    kind: "ambiguous",
    candidates: list.filter((c) => c.distance < threshold || (isRival(c) && c.distance < threshold + SIMILAR_MIN_MARGIN)),
    similar: rivals.length > 0,
  };
}
