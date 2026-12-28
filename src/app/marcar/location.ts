/**
 * Ubicación de la computadora del kiosco (solo navegador). Se renueva cada minuto
 * y avisa cuando conviene reportarla al servidor. Nunca detiene la marcación: si
 * no hay ubicación, el servidor decide según la configuración de la cerca.
 */
import { encodeGeoHeader, type GeoProblem } from "@/lib/kiosk/geofence";

const REFRESH_MS = 60_000;
const REPORT_EVERY_MS = 15 * 60_000;

let fix: { latitude: number; longitude: number; accuracyM: number; at: number } | null = null;
let problem: GeoProblem = "buscando";

/** Valor de la cabecera de ubicación para la siguiente petición. */
export function geoHeader(): string {
  if (!fix) return encodeGeoHeader({ status: problem });
  return encodeGeoHeader({ status: "ok", ...fix, ageS: (performance.now() - fix.at) / 1000 });
}

export function startLocation(report: () => void): { first: (ms: number) => Promise<void>; stop: () => void } {
  let resolveFirst: () => void = () => undefined;
  const firstResult = new Promise<void>((resolve) => {
    resolveFirst = resolve;
  });
  let lastKey = "";
  let lastReportAt = 0;
  let timer = 0;

  const settle = () => {
    resolveFirst();
    // Se reporta al cambiar el estado o la precisión (por tramos), y cada 15 minutos.
    const key = fix ? `ok:${Math.round(fix.accuracyM / 25)}` : problem;
    const now = performance.now();
    if (key === lastKey && now - lastReportAt < REPORT_EVERY_MS) return;
    lastKey = key;
    lastReportAt = now;
    report();
  };

  if (!("geolocation" in navigator)) {
    problem = "sin_soporte";
    settle();
  } else {
    const read = () => {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          fix = { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy, at: performance.now() };
          settle();
        },
        (e) => {
          if (e.code === e.PERMISSION_DENIED) fix = null;
          problem = e.code === e.PERMISSION_DENIED ? "denegada" : e.code === e.TIMEOUT ? "tiempo" : "no_disponible";
          settle();
        },
        { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 },
      );
    };
    read();
    timer = window.setInterval(read, REFRESH_MS);
  }

  return {
    first: (ms) => Promise.race([firstResult, new Promise<void>((resolve) => window.setTimeout(resolve, ms))]),
    stop: () => window.clearInterval(timer),
  };
}
