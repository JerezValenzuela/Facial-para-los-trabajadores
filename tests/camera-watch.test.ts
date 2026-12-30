import { describe, expect, it } from "vitest";
import { checkCamera, newCameraWatch, newStuckWatch, noteStuck, retryDelayMs, STUCK_EVERY_MS } from "@/lib/kiosk/camera-watch";
import { problemBodySchema } from "@/lib/kiosk/schemas";

/** Simula la vigilancia segundo a segundo y devuelve en qué segundo se detectó la falla. */
function watch(seconds: number, at: (s: number) => { live: boolean; frame: number }) {
  let w = newCameraWatch(0);
  for (let s = 1; s <= seconds; s++) {
    const { live, frame } = at(s);
    const r = checkCamera(w, s * 1000, live, frame);
    w = r.watch;
    if (r.problem) return { s, problem: r.problem };
  }
  return null;
}

describe("vigilancia de la cámara", () => {
  it("imagen que avanza → nunca hay falla", () => {
    expect(watch(600, (s) => ({ live: true, frame: s }))).toBeNull();
  });
  it("desconectada → se detecta en segundos; un parpadeo corto se ignora", () => {
    expect(watch(60, (s) => ({ live: s < 20, frame: Math.min(s, 20) }))).toEqual({ s: 23, problem: "camara_desconectada" });
    expect(watch(60, (s) => ({ live: s !== 20 && s !== 21, frame: s }))).toBeNull();
  });
  it("encendida pero congelada → se detecta a los 10 segundos", () => {
    expect(watch(60, (s) => ({ live: true, frame: Math.min(s, 20) }))).toEqual({ s: 30, problem: "camara_congelada" });
  });
  it("cuadro que nunca avanzó desde que se abrió → espera un minuto", () => {
    expect(watch(120, () => ({ live: true, frame: 0 }))).toEqual({ s: 61, problem: "camara_congelada" });
  });
  it("los reintentos se espacian y no se detienen", () => {
    expect([1, 2, 3, 4, 5, 500].map(retryDelayMs)).toEqual([3000, 5000, 10000, 20000, 20000, 20000]);
  });
});

describe("alguien delante que no logra escanear", () => {
  const run = (from: number, to: number, w = newStuckWatch()) => {
    let reports = 0;
    for (let t = from; t <= to; t += 200) {
      const r = noteStuck(w, t);
      w = r.watch;
      if (r.report) reports++;
    }
    return { w, reports };
  };
  it("una pasada corta no se anota; 15 segundos seguidos sí, una sola vez", () => {
    expect(run(0, 10_000).reports).toBe(0);
    expect(run(0, 300_000).reports).toBe(1);
  });
  it("si se va y vuelve, la cuenta empieza de nuevo", () => {
    expect(run(20_000, 30_000, run(0, 10_000).w).reports).toBe(0);
  });
  it("como mucho un aviso cada 10 minutos", () => {
    const first = run(0, 60_000);
    expect(run(100_000, 160_000, first.w).reports).toBe(0);
    expect(run(STUCK_EVERY_MS + 20_000, STUCK_EVERY_MS + 60_000, first.w).reports).toBe(1);
  });
});

describe("aviso de falla al servidor", () => {
  it("acepta el motivo y descarta fotos, rostros o textos extra", () => {
    const r = problemBodySchema.parse({ problem: "camara_ocupada", error: "NotReadableError", attempt: 1, thumbnail: "x", descriptor: [1] });
    expect(r).toEqual({ problem: "camara_ocupada", error: "NotReadableError", attempt: 1 });
  });
  it("rechaza motivos y errores inventados", () => {
    expect(problemBodySchema.safeParse({ problem: "otro" }).success).toBe(false);
    expect(problemBodySchema.safeParse({ problem: "modelos", error: "texto con espacios" }).success).toBe(false);
  });
});
