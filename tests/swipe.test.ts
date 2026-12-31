import { describe, expect, it } from "vitest";
import { startsAtEdge, swipeStep } from "@/lib/swipe";

const from = { x: 180, y: 400 };
const to = (right: number, down: number) => swipeStep(from, { x: from.x + right, y: from.y + down }, "right");
const toLeft = (left: number, down: number) => swipeStep(from, { x: from.x - left, y: from.y + down }, "left");

describe("deslizar para abrir el menú", () => {
  it("abre al ir de izquierda a derecha, aunque el dedo suba o baje un poco", () => {
    expect(to(50, 0)).toBe("swipe");
    expect(to(90, 40)).toBe("swipe");
    expect(to(90, -40)).toBe("swipe");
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
  it("deja libre el borde izquierdo, donde el teléfono vuelve atrás", () => {
    expect(startsAtEdge(8)).toBe(true);
    expect(startsAtEdge(60)).toBe(false);
  });
});

describe("deslizar para cerrar el menú", () => {
  it("cierra al ir de derecha a izquierda, aunque el dedo suba o baje un poco", () => {
    expect(toLeft(50, 0)).toBe("swipe");
    expect(toLeft(90, 40)).toBe("swipe");
    expect(toLeft(40, 5)).toBe("wait");
  });
  it("no cierra al recorrer el menú, en diagonal ni hacia la derecha", () => {
    expect(toLeft(10, -80)).toBe("cancel");
    expect(toLeft(70, 70)).toBe("cancel");
    expect(toLeft(-80, 0)).toBe("cancel");
  });
});
