/**
 * Cerca GPS del kiosco: lógica pura (la usan el navegador y el servidor).
 * La ubicación la reporta el navegador de la computadora del local y viaja en una
 * cabecera; el servidor decide si está dentro del radio de ALGUNA ferretería.
 */
export const GEO_HEADER = "x-kiosk-geo";

/** Una lectura más vieja que esto ya no sirve (la computadora la renueva cada minuto). */
export const MAX_READING_AGE_S = 600;

export const GEO_PROBLEMS = ["buscando", "denegada", "no_disponible", "tiempo", "sin_soporte"] as const;
export type GeoProblem = (typeof GEO_PROBLEMS)[number];

export type GeoReading =
  | { status: "ok"; latitude: number; longitude: number; accuracyM: number; ageS: number }
  | { status: GeoProblem };

export type GeoPoint = { id: string; latitude: number; longitude: number };

export type GeoVerdict = "dentro" | "dudoso" | "fuera" | "sin_ubicacion" | "sin_configurar";

export type GeoResult = {
  verdict: GeoVerdict;
  /** Metros hasta la ferretería más cercana (null si no se puede calcular). */
  distanceM: number | null;
  nearestId: string | null;
};

export function encodeGeoHeader(r: GeoReading): string {
  if (r.status !== "ok") return r.status;
  return ["ok", r.latitude.toFixed(6), r.longitude.toFixed(6), Math.round(r.accuracyM), Math.round(r.ageS)].join(";");
}

export function parseGeoHeader(value: string | null): GeoReading | null {
  if (!value || value.length > 100) return null;
  const [status, ...rest] = value.split(";");
  if (status !== "ok") {
    return (GEO_PROBLEMS as readonly string[]).includes(status) ? { status: status as GeoProblem } : null;
  }
  if (rest.length !== 4 || rest.some((v) => v.trim() === "")) return null;
  const [latitude, longitude, accuracyM, ageS] = rest.map(Number);
  if (![latitude, longitude, accuracyM, ageS].every(Number.isFinite)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) return null;
  if (accuracyM <= 0 || accuracyM > 100_000 || ageS < 0) return null;
  return { status: "ok", latitude, longitude, accuracyM, ageS };
}

/** Distancia en metros entre dos puntos (haversine, igual que en la app de choferes). */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Misma regla que choferes: dentro = a `radiusM` o menos de cualquiera de las
 * ferreterías y con una precisión de `maxAccuracyM` o mejor.
 */
export function evaluateGeofence(
  reading: GeoReading | null,
  points: GeoPoint[],
  rule: { radiusM: number; maxAccuracyM: number },
): GeoResult {
  if (!reading || reading.status !== "ok") {
    return { verdict: points.length ? "sin_ubicacion" : "sin_configurar", distanceM: null, nearestId: null };
  }
  let nearest: { id: string; d: number } | null = null;
  for (const p of points) {
    const d = distanceM(reading.latitude, reading.longitude, p.latitude, p.longitude);
    if (!nearest || d < nearest.d) nearest = { id: p.id, d };
  }
  if (!nearest) return { verdict: "sin_configurar", distanceM: null, nearestId: null };

  let verdict: GeoVerdict;
  if (reading.ageS > MAX_READING_AGE_S) verdict = "sin_ubicacion";
  else if (nearest.d > rule.radiusM + reading.accuracyM) verdict = "fuera";
  else if (reading.accuracyM > rule.maxAccuracyM || nearest.d > rule.radiusM) verdict = "dudoso";
  else verdict = "dentro";
  return { verdict, distanceM: nearest.d, nearestId: nearest.id };
}
