/**
 * Vigilancia de la cámara del kiosco (funciones PURAS): cada cuánto reintentar, cuándo la
 * cámara dejó de dar imagen y cuándo alguien lleva rato delante sin poder escanearse.
 */

/** Motivos que el kiosco informa al servidor. Nunca incluyen fotos, rostros ni nombres. */
export const KIOSK_PROBLEMS = [
  "modelos",
  "camara_permiso",
  "camara_no_encontrada",
  "camara_ocupada",
  "camara_sin_respuesta",
  "camara_error",
  "camara_desconectada",
  "camara_congelada",
  "deteccion",
  "recuperada",
  "escaneo_varias_personas",
  "escaneo_lejos",
  "escaneo_no_mira_de_frente",
] as const;
export type KioskProblem = (typeof KIOSK_PROBLEMS)[number];

const RETRY_MS = [3_000, 5_000, 10_000, 20_000];
/** Espera antes del siguiente intento (el primero es 1): 3, 5, 10 y luego cada 20 segundos. */
export function retryDelayMs(attempt: number): number {
  return RETRY_MS[Math.min(Math.max(attempt, 1), RETRY_MS.length) - 1];
}

/** Un corte más corto que esto se ignora (la cámara a veces parpadea sola). */
export const DEAD_MS = 3_000;
/** La cámara dice estar encendida, pero el cuadro no avanza. */
export const FROZEN_MS = 10_000;
/** Si el cuadro no avanzó NUNCA desde que se abrió, se espera más: puede ser rareza del navegador. */
export const NEVER_MOVED_MS = 60_000;

export type CameraWatch = { deadSince: number | null; frame: number; frameAt: number; moves: number };
export const newCameraWatch = (now: number): CameraWatch => ({ deadSince: null, frame: -1, frameAt: now, moves: -1 });

/** Revisa la cámara una vez (se llama cada segundo). `frame` = tiempo del video. */
export function checkCamera(
  w: CameraWatch,
  now: number,
  live: boolean,
  frame: number,
): { watch: CameraWatch; problem: "camara_desconectada" | "camara_congelada" | null } {
  const deadSince = live ? null : (w.deadSince ?? now);
  const moved = frame !== w.frame;
  const watch = { deadSince, frame, frameAt: moved ? now : w.frameAt, moves: w.moves + (moved ? 1 : 0) };
  if (deadSince !== null && now - deadSince >= DEAD_MS) return { watch, problem: "camara_desconectada" };
  if (live && now - watch.frameAt >= (watch.moves > 0 ? FROZEN_MS : NEVER_MOVED_MS)) return { watch, problem: "camara_congelada" };
  return { watch, problem: null };
}

/** Segundos con alguien delante sin lograr escanear antes de anotarlo. */
export const STUCK_MS = 15_000;
/** Tras un hueco sin nadie, la cuenta empieza de nuevo. */
export const STUCK_GAP_MS = 2_000;
/** Como mucho un aviso cada 10 minutos: es diagnóstico, no debe llenar la tabla. */
export const STUCK_EVERY_MS = 600_000;

export type StuckWatch = { since: number; seenAt: number; reportedAt: number | null };
export const newStuckWatch = (): StuckWatch => ({ since: 0, seenAt: -Infinity, reportedAt: null });

/** Hay un rostro delante que no cumple para escanear. ¿Toca anotarlo? */
export function noteStuck(w: StuckWatch, now: number): { watch: StuckWatch; report: boolean } {
  const since = now - w.seenAt > STUCK_GAP_MS ? now : w.since;
  const report = now - since >= STUCK_MS && (w.reportedAt === null || now - w.reportedAt >= STUCK_EVERY_MS);
  return { watch: { since, seenAt: now, reportedAt: report ? now : w.reportedAt }, report };
}
