/**
 * Ubicación de la computadora del kiosco (solo navegador). Se renueva cada minuto,
 * avisa cuando conviene reportarla al servidor y qué aviso mostrar en pantalla.
 * Nunca detiene la marcación: si no hay ubicación, el servidor decide según la
 * configuración de la cerca.
 */
import { encodeGeoHeader, type GeoProblem } from "@/lib/kiosk/geofence";

const REFRESH_MS = 60_000;
const REPORT_EVERY_MS = 15 * 60_000;

/** Qué le falta al equipo ("buscando" = todavía no dio permiso). null = todo bien. */
export type LocationIssue = GeoProblem | null;

export type LocationTracker = {
  first: (ms: number) => Promise<void>;
  /** Vuelve a pedir la ubicación (el botón «Activar ubicación»). */
  request: () => void;
  stop: () => void;
};

let fix: { latitude: number; longitude: number; accuracyM: number; at: number } | null = null;
let problem: GeoProblem = "buscando";

/** Valor de la cabecera de ubicación para la siguiente petición. */
export function geoHeader(): string {
  if (!fix) return encodeGeoHeader({ status: problem });
  return encodeGeoHeader({ status: "ok", ...fix, ageS: (performance.now() - fix.at) / 1000 });
}

export function startLocation(report: () => void, onIssue: (issue: LocationIssue) => void): LocationTracker {
  let resolveFirst: () => void = () => undefined;
  const firstResult = new Promise<void>((resolve) => {
    resolveFirst = resolve;
  });
  const supported = "geolocation" in navigator;
  let permission: PermissionStatus | null = null;
  let stopped = false;
  let lastKey = "";
  let lastReportAt = 0;
  let timer = 0;

  const issue = (): LocationIssue => {
    if (!supported) return "sin_soporte";
    if (permission?.state === "denied") return "denegada";
    if (fix) return null;
    if (permission?.state === "prompt") return "buscando";
    return problem === "buscando" ? null : problem;
  };

  const settle = () => {
    if (stopped) return;
    resolveFirst();
    onIssue(issue());
    // Se reporta al cambiar el estado o la precisión (por tramos), y cada 15 minutos.
    const key = fix ? `ok:${Math.round(fix.accuracyM / 25)}` : problem;
    const now = performance.now();
    if (key === lastKey && now - lastReportAt < REPORT_EVERY_MS) return;
    lastKey = key;
    lastReportAt = now;
    report();
  };

  const read = () => {
    if (stopped || !supported) return;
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

  if (!supported) {
    problem = "sin_soporte";
    settle();
  } else {
    read();
    timer = window.setInterval(() => {
      // Mientras el permiso siga sin responder, no se apilan más preguntas.
      if (permission?.state !== "prompt") read();
    }, REFRESH_MS);
    navigator.permissions
      ?.query({ name: "geolocation" })
      .then((status) => {
        if (stopped) return;
        permission = status;
        status.onchange = () => {
          if (status.state === "granted") {
            problem = "buscando";
            read();
          } else if (status.state === "denied") {
            fix = null;
            problem = "denegada";
          }
          settle();
        };
        // Pregunta sin responder: se muestra el aviso y se reporta que falta el permiso.
        if (status.state === "prompt") settle();
      })
      .catch(() => undefined);
  }

  return {
    first: (ms) => Promise.race([firstResult, new Promise<void>((resolve) => window.setTimeout(resolve, ms))]),
    request: read,
    stop: () => {
      stopped = true;
      window.clearInterval(timer);
      if (permission) permission.onchange = null;
    },
  };
}
