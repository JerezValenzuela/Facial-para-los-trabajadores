import { describe, expect, it } from "vitest";
import { decideIdentity, SIMILAR_MIN_MARGIN, type FaceCandidate } from "@/lib/face/decision";

const T = 0.5;
const c = (id: string, distance: number, over: Partial<FaceCandidate> = {}): FaceCandidate => ({
  employee_id: id, full_name: id, distance, frame_distances: [distance, distance, distance], similar_to: [], pin_ready: false, pin_locked: false, ...over,
});
const pair = (a: number, b: number, fa?: number[], fb?: number[]) => [
  c("ana", a, { similar_to: ["bea"], ...(fa ? { frame_distances: fa } : {}) }),
  c("bea", b, { similar_to: ["ana"], ...(fb ? { frame_distances: fb } : {}) }),
];

describe("regla general (personas que no se parecen a nadie)", () => {
  it("nadie bajo el umbral → desconocido", () => {
    expect(decideIdentity([c("a", 0.5), c("b", 0.8)], T).kind).toBe("unknown");
    expect(decideIdentity([], T)).toEqual({ kind: "unknown", best: null });
  });
  it("una sola persona bajo el umbral → es ella, aunque la segunda esté cerca (igual que antes)", () => {
    const d = decideIdentity([c("b", 0.51), c("a", 0.49)], T);
    expect(d.kind === "clear" && d.match.employee_id).toBe("a");
  });
  it("dos bajo el umbral, pero la primera gana con claridad → es ella", () => {
    const d = decideIdentity([c("b", 0.49), c("a", 0.36)], T);
    expect(d.kind === "clear" && d.match.employee_id).toBe("a");
  });
  it("dos bajo el umbral sin ventaja suficiente → ambiguo", () => {
    const d = decideIdentity([c("a", 0.36), c("b", 0.36 + SIMILAR_MIN_MARGIN - 0.001)], T);
    expect(d).toMatchObject({ kind: "ambiguous", similar: false });
  });
  it("un solo fotograma sin ventaja → ambiguo, aunque el promedio alcance", () => {
    const d = decideIdentity([c("a", 0.36, { frame_distances: [0.33, 0.33, 0.42] }), c("b", 0.49)], T);
    expect(d.kind).toBe("ambiguous");
  });
  it("sin detalle por fotograma → ambiguo (igual que antes)", () => {
    expect(decideIdentity([c("a", 0.2, { frame_distances: [] }), c("b", 0.49, { frame_distances: [] })], T).kind).toBe("ambiguous");
  });
  it("tres bajo el umbral: hay que ganarle a todas", () => {
    expect(decideIdentity([c("a", 0.3), c("b", 0.45), c("d", 0.47)], T).kind).toBe("clear");
    expect(decideIdentity([c("a", 0.3), c("b", 0.38), c("d", 0.47)], T).kind).toBe("ambiguous");
  });
});

describe("regla estricta entre personas parecidas", () => {
  it("ventaja suficiente en el promedio y en cada fotograma → identificación normal", () => {
    const d = decideIdentity(pair(0.28, 0.42), T);
    expect(d.kind === "clear" && d.match.employee_id).toBe("ana");
  });
  it("ventaja menor que el margen → ambiguo entre las dos", () => {
    const d = decideIdentity(pair(0.3, 0.3 + SIMILAR_MIN_MARGIN - 0.001), T);
    expect(d.kind === "ambiguous" && d.candidates.map((x) => x.employee_id)).toEqual(["ana", "bea"]);
  });
  it("APARENTEMENTE CLARA pero dudosa: solo una bajo el umbral y la parecida justo encima → ambiguo", () => {
    // Con la regla de siempre esto marcaría a nombre de Bea sin preguntar.
    const d = decideIdentity([c("bea", 0.47, { similar_to: ["ana"] }), c("ana", 0.52, { similar_to: ["bea"] })], T);
    expect(d.kind === "ambiguous" && d.candidates.map((x) => x.employee_id)).toEqual(["bea", "ana"]);
  });
  it("un fotograma que contradice al resto basta para no decidir", () => {
    const d = decideIdentity(pair(0.28, 0.42, [0.25, 0.25, 0.34], [0.43, 0.43, 0.4]), T);
    expect(d.kind).toBe("ambiguous");
  });
  it("sin detalle por fotograma no se considera clara", () => {
    expect(decideIdentity(pair(0.2, 0.48, [], []), T).kind).toBe("ambiguous");
  });
  it("la parecida que está lejos de verdad no puede confirmar con PIN", () => {
    const d = decideIdentity([c("ana", 0.45, { similar_to: ["bea"] }), c("carlos", 0.48), c("bea", 0.75, { similar_to: ["ana"] })], T);
    expect(d.kind === "ambiguous" && d.candidates.map((x) => x.employee_id)).toEqual(["ana", "carlos"]);
  });
});
