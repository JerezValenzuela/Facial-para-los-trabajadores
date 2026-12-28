import { describe, expect, it } from "vitest";
import { distanceM, encodeGeoHeader, evaluateGeofence, parseGeoHeader, type GeoReading } from "@/lib/kiosk/geofence";

// Puntos inventados: A y B separados unos 2 km.
const A = { id: "a", latitude: 0, longitude: -78 };
const B = { id: "b", latitude: 0.018, longitude: -78 };
const RULE = { radiusM: 100, maxAccuracyM: 50 };
/** Lectura a `north` metros al norte de A. */
const at = (north: number, accuracyM = 20, ageS = 5): GeoReading => ({
  status: "ok",
  latitude: north / 111_195,
  longitude: -78,
  accuracyM,
  ageS,
});
const verdict = (r: GeoReading | null) => evaluateGeofence(r, [A, B], RULE).verdict;

describe("cerca GPS del kiosco", () => {
  it("mide distancias en metros", () => {
    expect(distanceM(0, -78, 0.001, -78)).toBeCloseTo(111.2, 0);
  });
  it("vale estar a 100 m o menos de cualquiera de las dos", () => {
    expect(verdict(at(0))).toBe("dentro");
    expect(verdict(at(95))).toBe("dentro");
    expect(evaluateGeofence(at(2001), [A, B], RULE)).toMatchObject({ verdict: "dentro", nearestId: "b" });
  });
  it("distingue fuera, dudoso y sin ubicación", () => {
    expect(verdict(at(500))).toBe("fuera");
    expect(verdict(at(110))).toBe("dudoso"); // el círculo de precisión toca el radio
    expect(verdict(at(0, 300))).toBe("dudoso"); // precisión demasiado mala
    expect(verdict(at(0, 20, 3600))).toBe("sin_ubicacion"); // lectura vieja
    expect(verdict({ status: "denegada" })).toBe("sin_ubicacion");
    expect(verdict(null)).toBe("sin_ubicacion");
  });
  it("sin puntos cargados no bloquea", () => {
    expect(evaluateGeofence(at(500), [], RULE).verdict).toBe("sin_configurar");
  });
  it("la cabecera va y vuelve, y rechaza basura", () => {
    expect(parseGeoHeader(encodeGeoHeader(at(0, 33.4, 7)))).toMatchObject({ status: "ok", accuracyM: 33, ageS: 7 });
    expect(parseGeoHeader("denegada")).toEqual({ status: "denegada" });
    for (const bad of [null, "", "ok", "ok;1;2;3", "ok;;;;", "ok;91;0;5;1", "ok;0;0;5;1", "ok;1;2;-5;1", "x".repeat(200)]) {
      expect(parseGeoHeader(bad)).toBeNull();
    }
  });
});
