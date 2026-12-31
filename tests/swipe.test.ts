import { describe, expect, it } from "vitest";
import { startsAtEdge, swipeStep } from "@/lib/swipe";

const from = { x: 180, y: 400 };
const to = (right: number, down: number) => swipeStep(from, { x: from.x + right, y: from.y + down });

describe("deslizar para abrir el menú", () => {
  it("abre al ir de izquierda a derecha, aunque el dedo suba o baje un poco", () => {
    expect(to(60, 0)).toBe("open");
    expect(to(90, 40)).toBe("open");
    expect(to(90, -40)).toBe("open");
  });
  it("espera mientras el recorrido es corto", () => {
    expect(to(5, 5)).toBe("wait");
    expect(to(40, 5)).toBe("wait");
  });
  it("no abre al subir o bajar la página, en diagonal ni hacia la izquierda", () => {
    expect(to(0, 80)).toBe("cancel");
    expect(to(10, -80)).toBe("cancel");
    expect(to(70, 70)).toBe("cancel");
    expect(to(-80, 0)).toBe("cancel");
  });
  it("deja libres los bordes de la pantalla", () => {
    expect(startsAtEdge(8, 390)).toBe(true);
    expect(startsAtEdge(385, 390)).toBe(true);
    expect(startsAtEdge(60, 390)).toBe(false);
  });
});
