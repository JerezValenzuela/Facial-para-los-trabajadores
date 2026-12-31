"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  CameraError,
  cameraIsLive,
  captureScene,
  captureThumbnail,
  computeDescriptor,
  detectFaces,
  loadFaceApi,
  openCamera,
  stopCamera,
  type FaceSnapshot,
} from "@/lib/face/browser";
import {
  LIVENESS,
  STEP_LABEL,
  stepProgress,
  type LivenessFrame,
  type LivenessStep,
} from "@/lib/face/liveness";
import { detectMobile, type DeviceSignals } from "@/lib/security/device";
import Link from "next/link";
import { KIOSK_ACTION_LABEL, type AttendanceEventType, type KioskOption } from "@/lib/attendance/events";
import { formatPermissionHours, permissionEnd, PERMISSION_HOUR_OPTIONS } from "@/lib/attendance/permissions";
import { TOLERANCE_NOTICE_SECONDS, type ToleranceNotice } from "@/lib/attendance/tolerance-notice";
import { ForgotExitWarning } from "./forgot-exit-warning";
import { ToleranceChangeNotice } from "./tolerance-change-notice";
import { PinPanel, PinPhotoPanel } from "./pin-panels";
import { geoHeader, startLocation, type LocationIssue, type LocationTracker } from "./location";
import { LocationNotice } from "./location-notice";
import { GEO_HEADER } from "@/lib/kiosk/geofence";
import {
  checkCamera,
  newCameraWatch,
  newStuckWatch,
  noteStuck,
  retryDelayMs,
  type KioskProblem,
} from "@/lib/kiosk/camera-watch";
import {
  IconAlertLine,
  IconArrowLeft,
  IconArrowRight,
  IconCameraLine,
  IconCheckLine,
  IconFileText,
  IconLock,
  IconTarget,
} from "@/components/icons";

// ---------------------------------------------------------------------------
// Tipos y constantes
// ---------------------------------------------------------------------------
type IdentifiedPhase = {
  name: "identified";
  ticket: string;
  firstName: string;
  options: KioskOption[];
  suggested: AttendanceEventType | null;
  /** Segundos para elegir (15, o 35 si antes salió el aviso de salida olvidada). */
  seconds: number;
  /** Confirmado con PIN y foto (no solo con el rostro). */
  byPin: boolean;
};

/** Aviso de la tolerancia de 7 minutos antes de las opciones (1, 2 y 3 de enero de 2027, y el 31 de diciembre en el almuerzo). */
type TolerancePhase = { name: "tolerance"; firstName: string; notice: ToleranceNotice; next: IdentifiedPhase };

type Phase =
  | { name: "boot"; note: string }
  | { name: "blocked"; title: string; message: string }
  | { name: "idle" }
  | { name: "preparing" }
  | { name: "challenge"; steps: LivenessStep[]; stepIndex: number }
  | { name: "final"; total: number }
  | { name: "verifying" }
  /** Rostro ambiguo: capturas extra antes de pedir el PIN. */
  | { name: "refining" }
  /** PIN de respaldo. Los números escritos desaparecen al salir de esta fase. */
  | { name: "pin"; session: string; digits: string; sending: boolean; error: string | null }
  /** Foto obligatoria tras el PIN correcto (error = hay que repetirla). */
  | { name: "pinPhoto"; session: string; error: string | null }
  | IdentifiedPhase
  /** Aviso rojo "olvidaste marcar tu salida" antes de mostrar las opciones. */
  | { name: "reminder"; dayLabel: string; next: IdentifiedPhase | TolerancePhase }
  | TolerancePhase
  | { name: "marking"; firstName: string; label: string }
  | { name: "success"; firstName: string; title: string; time: string; info: string | null; warn: boolean }
  | {
      name: "permission";
      ticket: string;
      firstName: string;
      step: "kind" | "hours";
      hours: number | null;
      startTime: string;
      sending: boolean;
    }
  | { name: "notice"; tone: "error" | "info"; title: string; message: string };

type ChallengeState = {
  id: string;
  steps: LivenessStep[];
  frames: LivenessFrame[];
  t0: number;
  stepIndex: number;
  /** Orientación de la cámara detectada en el primer giro (−1 = imagen en espejo). */
  flip: 1 | -1 | 0;
  startDescriptor: number[];
  frontalCount: number;
  finishing: boolean;
};

const CHALLENGE_TIMEOUT_MS = 20_000;
/** Duración del aviso "olvidaste marcar tu salida" (luego aparecen las opciones). */
const FORGOT_EXIT_REMINDER_SECONDS = 5;
/** Tiempo para elegir la marcación; si se acaba, hay que volver a escanear el rostro. */
const CHOICE_SECONDS = 15;
/** Segundos EXTRA para elegir cuando antes salió el aviso rojo (15 + 20 = 35). */
const FORGOT_EXIT_EXTRA_SECONDS = 20;
/** El panel de permiso necesita más tiempo (horas y hora de inicio); se reinicia con cada toque. */
const PERMISSION_TIMEOUT_MS = 60_000;
const SUCCESS_DISPLAY_MS = 6_000;
const NOTICE_DISPLAY_MS = 5_000;
const PRESENCE_FRAMES = 6;
/** PIN: segundos sin tocar nada antes de cancelar y volver al inicio. */
const PIN_IDLE_MS = 20_000;
/** PIN: segundos sin ver un rostro (mirar el teclado no cuenta como irse). */
const PIN_AWAY_MS = 10_000;
/** Cuánto se espera la primera ubicación antes de seguir sin ella. */
const FIRST_LOCATION_MS = 4_000;
/** Respuestas de la cerca GPS: el kiosco reintenta solo. */
const GEO_CODES = ["sin_ubicacion", "ubicacion_dudosa", "fuera_de_zona"];
/** Errores seguidos analizando la imagen antes de recargar la página (el motor gráfico se cayó). */
const DETECT_ERRORS_MS = 15_000;
/** Un rostro más chico que esto está de paso, no intentando marcar. */
const STUCK_MIN_SIZE = 0.08;
/** Tiempo máximo para conseguir una foto con un solo rostro claro. */
const PIN_PHOTO_MS = 6_000;

type ApiResult = { ok: boolean; status: number; data: Record<string, unknown> };

async function api(path: string, body: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", [GEO_HEADER]: geoHeader() },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok && data.ok === true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { message: "Sin conexión con el servidor. Revisa el internet del local." } };
  }
}

/** Reloj monotónico (solo se llama desde eventos y efectos, nunca al renderizar). */
function monotonicNow(): number {
  return performance.now();
}

/** Sesión de confirmación que abre el servidor cuando el rostro es ambiguo (o null). */
function pinSessionOf(r: ApiResult): string | null {
  const session = (r.data.pin as { session?: unknown } | undefined)?.session;
  return typeof session === "string" ? session : null;
}

function deviceSignals(): DeviceSignals {
  return {
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    screenWidth: Math.round(window.screen.width),
    screenHeight: Math.round(window.screen.height),
    coarsePointer: window.matchMedia("(pointer: coarse)").matches,
    canHover: window.matchMedia("(hover: hover)").matches,
  };
}

function beep(ok: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 880 : 220;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (ok ? 0.25 : 0.45));
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.25 : 0.45));
    osc.onended = () => void ctx.close();
  } catch {
    // sin audio: no es crítico
  }
}

const clockFmt = new Intl.DateTimeFormat("es-EC", {
  timeZone: "America/Guayaquil",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const dateFmt = new Intl.DateTimeFormat("es-EC", {
  timeZone: "America/Guayaquil",
  weekday: "long",
  day: "numeric",
  month: "long",
});

// ---------------------------------------------------------------------------
// Componente
// ---------------------------------------------------------------------------
export function KioskClient({ branchCode }: { branchCode?: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const meterRef = useRef<HTMLDivElement>(null);
  const faceapiRef = useRef<Awaited<ReturnType<typeof loadFaceApi>> | null>(null);
  const challengeRef = useRef<ChallengeState | null>(null);
  const presenceRef = useRef(0);
  const restUntilRef = useRef(0);
  const lastSeenRef = useRef(0);
  const deviceRef = useRef<DeviceSignals>({});
  /** Sucursal que identifica de frente, sin giros de cabeza (Pucará): lo decide el servidor. */
  const frontalRef = useRef(false);
  /** Confirmación con PIN abierta y aún sin marcar: al abandonar se cierra y se borra su foto. */
  const pinSessionRef = useRef<string | null>(null);
  const [frontalMode, setFrontalMode] = useState(false);
  const locationRef = useRef<LocationTracker | null>(null);
  const stuckRef = useRef(newStuckWatch());
  const [locationIssue, setLocationIssue] = useState<LocationIssue>(null);

  const [phase, setPhase] = useState<Phase>({ name: "boot", note: "Iniciando…" });
  const [hint, setHint] = useState("Acércate a la cámara para marcar");
  const [branchName, setBranchName] = useState<string | null>(null);
  const [devMode, setDevMode] = useState(false);
  const [clock, setClock] = useState<{ time: string; date: string }>({ time: "--:--:--", date: "" });
  const [offsetMs, setOffsetMs] = useState(0);

  // ---- Reloj sincronizado con la hora oficial del servidor ----
  useEffect(() => {
    let alive = true;
    fetch("/api/kiosk/time", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { now?: string }) => {
        if (alive && d.now) setOffsetMs(new Date(d.now).getTime() - Date.now());
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const tick = () => {
      const now = new Date(Date.now() + offsetMs);
      setClock({ time: clockFmt.format(now), date: dateFmt.format(now) });
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [offsetMs]);

  /** Cierra la confirmación con PIN pendiente (si la hay); el servidor borra su foto sin usar. */
  const closePinSession = useCallback(() => {
    const session = pinSessionRef.current;
    pinSessionRef.current = null;
    if (session) void api("/api/kiosk/pin/cancel", { session, device: deviceRef.current, branchCode });
  }, [branchCode]);

  // ---- Volver solo a la pantalla de espera ----
  useEffect(() => {
    let ms = 0;
    if (phase.name === "success") ms = SUCCESS_DISPLAY_MS;
    else if (phase.name === "notice") ms = NOTICE_DISPLAY_MS;
    else if (phase.name === "reminder") ms = FORGOT_EXIT_REMINDER_SECONDS * 1000;
    else if (phase.name === "tolerance") ms = TOLERANCE_NOTICE_SECONDS * 1000;
    else if (phase.name === "identified") ms = phase.seconds * 1000;
    else if (phase.name === "permission" && !phase.sending) ms = PERMISSION_TIMEOUT_MS;
    else if ((phase.name === "pin" && !phase.sending) || (phase.name === "pinPhoto" && phase.error)) ms = PIN_IDLE_MS;
    else if (phase.name === "challenge" || phase.name === "final") ms = CHALLENGE_TIMEOUT_MS;
    if (!ms) return;
    const id = window.setTimeout(() => {
      if (phase.name === "reminder" || phase.name === "tolerance") {
        // Terminó el aviso: recién ahora empiezan los segundos para elegir. El tiempo
        // que no se vio la cara durante el aviso (se echan para atrás a leerlo) no
        // cuenta: si no, la regla de "se fue" cancelaba las opciones al instante.
        lastSeenRef.current = monotonicNow();
        setPhase(phase.next);
        return;
      }
      if (phase.name === "challenge" || phase.name === "final") {
        const ch = challengeRef.current;
        challengeRef.current = null;
        // Se informa al servidor para que quede registrado el motivo (diagnóstico).
        if (ch) {
          void api("/api/kiosk/abort", {
            challengeId: ch.id,
            reason: phase.name === "final" ? "sin_mirar_al_centro" : "tiempo_agotado",
            stepIndex: ch.stepIndex,
            frames: ch.frames,
            device: deviceRef.current,
            branchCode,
          });
        }
        setPhase({
          name: "notice",
          tone: "error",
          title: "Tiempo agotado",
          message: "No se completó la verificación. Vuelve a intentarlo siguiendo las instrucciones.",
        });
        return;
      }
      if (phase.name === "identified" || phase.name === "permission") {
        // No eligió a tiempo: la identificación se descarta y se vuelve a escanear.
        setHint("Se acabó el tiempo para elegir. Mira a la cámara para escanearte de nuevo.");
      }
      if (phase.name !== "success") closePinSession();
      restUntilRef.current = monotonicNow() + 3000;
      setPhase({ name: "idle" });
    }, ms);
    return () => window.clearTimeout(id);
  }, [phase, branchCode, closePinSession]);

  // ---- PIN de respaldo: solo cuando el rostro es ambiguo ----
  /** Capturas de un SOLO rostro claro y de frente (o null si no se logra en `ms`). */
  async function captureFace(count: number, ms: number): Promise<{ descriptors: number[][]; thumbnail: string; scene: string } | null> {
    const faceapi = faceapiRef.current;
    const video = videoRef.current;
    if (!faceapi || !video) return null;
    const limit = monotonicNow() + ms;
    let descriptors: number[][] = [];
    while (monotonicNow() < limit) {
      if (!cameraIsLive(video)) return null; // cámara desconectada: nunca usar el último cuadro congelado
      if (descriptors.length) await new Promise((res) => window.setTimeout(res, 150));
      const snap = await detectFaces(faceapi, video).catch(() => null);
      const good = snap && snap.faces === 1 && snap.score >= 0.6 && snap.metrics.size >= 0.15 && Math.abs(snap.metrics.yaw) <= 0.2;
      const d = good ? await computeDescriptor(faceapi, video).catch(() => null) : null;
      if (!d) {
        // Se movió, se fue o apareció alguien más: se empieza de nuevo.
        descriptors = [];
        await new Promise((res) => window.setTimeout(res, 120));
        continue;
      }
      descriptors.push(d.descriptor);
      if (descriptors.length < count) continue;
      if (!cameraIsLive(video)) return null;
      const thumbnail = captureThumbnail(video, snap!.box);
      const scene = captureScene(video);
      return thumbnail && scene ? { descriptors, thumbnail, scene } : null;
    }
    return null;
  }

  /** Rostro ambiguo: 3 capturas más; si aún hay duda y alguien tiene PIN, se pide. */
  async function resolveAmbiguous(session: string) {
    pinSessionRef.current = session;
    setPhase({ name: "refining" });
    const shot = await captureFace(3, PIN_PHOTO_MS);
    if (pinSessionRef.current !== session) return;
    if (!shot) {
      closePinSession();
      beep(false);
      setPhase({ name: "notice", tone: "error", title: "Solo una persona", message: "Colócate solo tú frente a la cámara, de frente, y vuelve a intentarlo." });
      return;
    }
    const r = await api("/api/kiosk/pin/refine", { session, ...shot, device: deviceRef.current, branchCode });
    if (r.ok) {
      pinSessionRef.current = null; // identificado con el rostro: ya no hay PIN de por medio
      return showIdentification(r.data);
    }
    if (r.data.code !== "pin_requerido") return handleError(r);
    lastSeenRef.current = monotonicNow();
    setPhase({ name: "pin", session, digits: "", sending: false, error: null });
  }

  async function submitPin(session: string, pin: string) {
    setPhase({ name: "pin", session, digits: pin, sending: true, error: null });
    const r = await api("/api/kiosk/pin/verify", { session, pin, device: deviceRef.current, branchCode });
    if (pinSessionRef.current !== session) return;
    lastSeenRef.current = monotonicNow();
    if (r.ok) return void takePinPhoto(session);
    // Se puede corregir aquí mismo; cualquier otro caso termina la confirmación.
    if (r.data.code === "pin_incorrecto" || r.status === 0 || r.status === 429) {
      beep(false);
      return setPhase({ name: "pin", session, digits: "", sending: false, error: String(r.data.message ?? "Intenta de nuevo.") });
    }
    handleError(r);
  }

  async function takePinPhoto(session: string) {
    setPhase({ name: "pinPhoto", session, error: null });
    const shot = await captureFace(2, PIN_PHOTO_MS);
    if (pinSessionRef.current !== session) return;
    if (!shot) {
      beep(false);
      const live = videoRef.current ? cameraIsLive(videoRef.current) : false;
      return setPhase({
        name: "pinPhoto",
        session,
        error: live
          ? "No vemos bien tu rostro. Colócate solo tú frente a la cámara, con buena luz."
          : "La cámara se desconectó. Sin foto no se puede marcar con PIN: revisa el cable o avisa al administrador.",
      });
    }
    const r = await api("/api/kiosk/pin/photo", { session, ...shot, device: deviceRef.current, branchCode });
    if (pinSessionRef.current !== session) return;
    if (r.ok) {
      // Botones de siempre. Si es "ya completó" o "espera", no queda nada pendiente por marcar.
      if (r.data.status !== "identified") closePinSession();
      return showIdentification(r.data, true);
    }
    const retry = ["foto_invalida", "foto_no_guardada", "foto_repetida"].includes(String(r.data.code)) || r.status === 0;
    if (!retry) return handleError(r);
    beep(false);
    setPhase({ name: "pinPhoto", session, error: String(r.data.message ?? "No se pudo guardar la foto. Vuelve a intentarlo.") });
  }

  /** Cancelar o volver al reconocimiento facial: no queda nada guardado. */
  function leavePin(retryFace: boolean) {
    closePinSession();
    setHint(retryFace ? "Mira de frente a la cámara, con buena luz" : "Acércate a la cámara para marcar");
    restUntilRef.current = monotonicNow() + (retryFace ? 800 : 3000);
    setPhase({ name: "idle" });
  }

  // ---- Lógica por cuadro de video ----
  async function startChallenge() {
    const faceapi = faceapiRef.current;
    const video = videoRef.current;
    if (!faceapi || !video) return;
    setPhase({ name: "preparing" });
    const r = await api("/api/kiosk/challenge", { device: deviceRef.current, branchCode });
    if (!r.ok) return handleError(r);
    const start = await computeDescriptor(faceapi, video);
    if (!start) {
      setPhase({
        name: "notice",
        tone: "error",
        title: "Solo una persona",
        message: "Colócate solo tú frente a la cámara, de frente, y vuelve a intentarlo.",
      });
      return;
    }
    const steps = (r.data.steps as LivenessStep[]) ?? [];
    challengeRef.current = {
      id: String(r.data.challengeId),
      steps,
      frames: [],
      t0: monotonicNow(),
      stepIndex: 0,
      flip: 0,
      startDescriptor: start.descriptor,
      frontalCount: 0,
      finishing: false,
    };
    setHint("");
    setPhase({ name: "challenge", steps, stepIndex: 0 });
  }

  async function finishChallenge(snap: FaceSnapshot) {
    const ch = challengeRef.current;
    const faceapi = faceapiRef.current;
    const video = videoRef.current;
    if (!ch || !faceapi || !video || ch.finishing) return;
    ch.finishing = true;
    const end = await computeDescriptor(faceapi, video);
    if (!end) {
      ch.finishing = false;
      ch.frontalCount = 0;
      return;
    }
    const thumbnail = captureThumbnail(video, snap.box);
    // Foto completa con el fondo: permite verificar que la marcación fue en el local.
    const scene = captureScene(video);
    setPhase({ name: "verifying" });
    const r = await api("/api/kiosk/identify", {
      challengeId: ch.id,
      frames: ch.frames,
      descriptors: [ch.startDescriptor, end.descriptor],
      thumbnail: thumbnail ?? undefined,
      scene: scene ?? undefined,
      device: deviceRef.current,
      branchCode,
    });
    challengeRef.current = null;
    if (!r.ok) return pinSessionOf(r) ? resolveAmbiguous(pinSessionOf(r)!) : handleError(r);
    showIdentification(r.data);
  }

  /**
   * PUCARÁ: identificación solo mirando de frente (sin reto de giros). El servidor
   * reconoce con el mismo umbral y responde igual que la verificación con giros: el
   * trabajador ve sus botones y la marcación se guarda SOLO al pulsar uno.
   */
  async function frontalIdentify(snap: FaceSnapshot) {
    const faceapi = faceapiRef.current;
    const video = videoRef.current;
    if (!faceapi || !video) return;
    setPhase({ name: "verifying" });
    // 3 capturas de frente: su promedio se compara; el servidor exige que sean la misma persona.
    const captures: number[][] = [];
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((res) => window.setTimeout(res, 150));
      const c = await computeDescriptor(faceapi, video);
      if (!c) break;
      captures.push(c.descriptor);
    }
    if (captures.length < 3) {
      setPhase({
        name: "notice",
        tone: "error",
        title: "Solo una persona",
        message: "Colócate solo tú frente a la cámara, de frente, y vuelve a intentarlo.",
      });
      return;
    }
    const thumbnail = captureThumbnail(video, snap.box);
    const scene = captureScene(video);
    const r = await api("/api/kiosk/frontal", {
      descriptors: captures,
      thumbnail: thumbnail ?? undefined,
      scene: scene ?? undefined,
      device: deviceRef.current,
      branchCode,
    });
    if (!r.ok) {
      if (r.data.code === "no_aplica") {
        // El servidor manda: esta sucursal usa la verificación con giros.
        frontalRef.current = false;
        setFrontalMode(false);
        return startChallenge();
      }
      return pinSessionOf(r) ? resolveAmbiguous(pinSessionOf(r)!) : handleError(r);
    }
    showIdentification(r.data);
  }

  /** Respuesta de identificación (con giros o de frente): botones, aviso o "ya completó". */
  function showIdentification(d: Record<string, unknown>, byPin = false) {
    const employee = (d.employee as { firstName: string }) ?? { firstName: "" };
    if (d.status === "identified") {
      const identified: IdentifiedPhase = {
        name: "identified",
        ticket: String(d.ticket),
        firstName: employee.firstName,
        options: (d.options as KioskOption[]) ?? [],
        suggested: (d.suggested as AttendanceEventType | null) ?? null,
        seconds: CHOICE_SECONDS,
        byPin,
      };
      const notice = d.toleranceNotice as ToleranceNotice | null | undefined;
      /** Las opciones, o antes el aviso de tolerancia si hoy toca. */
      const withNotice = (next: IdentifiedPhase): IdentifiedPhase | TolerancePhase =>
        notice ? { name: "tolerance", firstName: employee.firstName, notice, next } : next;
      const forgot = d.forgotExit as { label?: string } | null | undefined;
      if (forgot?.label) {
        beep(false);
        setPhase({
          name: "reminder",
          dayLabel: forgot.label,
          next: withNotice({ ...identified, seconds: CHOICE_SECONDS + FORGOT_EXIT_EXTRA_SECONDS }),
        });
      } else {
        setPhase(withNotice(identified));
      }
    } else if (d.status === "cooldown") {
      setPhase({
        name: "notice",
        tone: "info",
        title: `Hola, ${employee.firstName}`,
        message: `Acabas de marcar. Espera ${Number(d.waitSeconds) || 60} segundos antes de la siguiente marcación.`,
      });
    } else {
      setPhase({
        name: "notice",
        tone: "info",
        title: `Hola, ${employee.firstName}`,
        message: String(d.message ?? "Ya registraste todas tus marcaciones de hoy. ¡Buen descanso!"),
      });
    }
  }

  function handleError(r: ApiResult) {
    challengeRef.current = null;
    closePinSession();
    const code = String(r.data.code ?? "");
    const message = String(r.data.message ?? "Ocurrió un error. Intenta de nuevo.");
    beep(false);
    if (code === "ip_no_permitida") {
      setPhase({
        name: "blocked",
        title: "Equipo no autorizado",
        message: `${message} IP detectada: ${String(r.data.ip ?? "desconocida")}. El administrador debe registrarla en Sucursales e IPs.`,
      });
    } else if (code === "movil") {
      setPhase({ name: "blocked", title: "Dispositivo no permitido", message });
    } else {
      setPhase({ name: "notice", tone: "error", title: "No se pudo completar", message });
    }
  }

  async function confirmMark(eventType: AttendanceEventType) {
    if (phase.name !== "identified") return;
    const { ticket, firstName } = phase;
    const chosenLabel = KIOSK_ACTION_LABEL[eventType];
    setPhase({ name: "marking", firstName, label: chosenLabel });
    const r = await api("/api/kiosk/mark", { ticket, eventType, device: deviceRef.current, branchCode });
    if (!r.ok) return handleError(r);
    pinSessionRef.current = null; // la foto ya pertenece a esta marcación
    beep(true);
    setPhase({
      name: "success",
      firstName: String(r.data.firstName ?? firstName),
      title: `${String(r.data.eventLabel ?? chosenLabel)} ${eventType === "REGRESO_ALMUERZO" ? "registrado" : "registrada"}`,
      time: String(r.data.time ?? ""),
      info: (r.data.info as string | null) ?? null,
      warn: Boolean(r.data.warn),
    });
  }

  function startPermission() {
    if (phase.name !== "identified") return;
    setPhase({
      name: "permission",
      ticket: phase.ticket,
      firstName: phase.firstName,
      step: "kind",
      hours: null,
      startTime: clock.time.slice(0, 5),
      sending: false,
    });
  }

  async function submitPermission(kind: "dia_completo" | "horas") {
    if (phase.name !== "permission" || phase.sending) return;
    const { ticket, firstName, hours, startTime } = phase;
    if (kind === "horas" && (!hours || !/^\d{2}:\d{2}$/.test(startTime))) return;
    setPhase({ ...phase, sending: true });
    const r = await api("/api/kiosk/permission", {
      ticket,
      kind,
      ...(kind === "horas" ? { hours, startTime } : {}),
      device: deviceRef.current,
      branchCode,
    });
    if (!r.ok) return handleError(r);
    pinSessionRef.current = null;
    beep(true);
    setPhase({
      name: "success",
      firstName: String(r.data.firstName ?? firstName),
      title: "Permiso registrado",
      time: String(r.data.time ?? ""),
      info: String(r.data.detail ?? ""),
      warn: false,
    });
  }

  function cancelIdentified() {
    closePinSession();
    restUntilRef.current = monotonicNow() + 3000;
    setPhase({ name: "idle" });
  }

  /** Informa una falla del equipo al servidor (solo diagnóstico; si no hay internet, se pierde). */
  const reportProblem = useEffectEvent((problem: KioskProblem, extra: { error?: string; attempt?: number; seconds?: number } = {}) => {
    const error = extra.error && /^[A-Za-z]{1,40}$/.test(extra.error) ? extra.error : undefined;
    void api("/api/kiosk/problem", { problem, ...extra, error, device: deviceRef.current, branchCode });
  });

  /** Alguien está delante pero no cumple para escanear: si dura, se anota el motivo. */
  const trackStuck = useEffectEvent((now: number, size: number, problem: KioskProblem) => {
    if (size < STUCK_MIN_SIZE) return;
    const { watch, report } = noteStuck(stuckRef.current, now);
    stuckRef.current = watch;
    if (report) reportProblem(problem, { seconds: Math.round((now - watch.since) / 1000) });
  });

  /** El análisis del rostro falló a medias: sin esto la pantalla quedaría en «Verificando» para siempre. */
  const scanFailed = useEffectEvent((e: unknown) => {
    challengeRef.current = null;
    reportProblem("deteccion", { error: (e as { name?: string } | null)?.name });
    setPhase({
      name: "notice",
      tone: "error",
      title: "No se pudo leer el rostro",
      message: "Vuelve a ponerte frente a la cámara para intentarlo de nuevo.",
    });
  });

  /**
   * ¿Se puede volver a abrir la cámara ahora? Solo sin nadie a mitad de una marcación. Un reto
   * de giros sí se corta: sin imagen no puede terminar (salvo si ya se está enviando).
   */
  const releaseForCamera = useEffectEvent((): boolean => {
    if (phase.name === "idle") return true;
    if (phase.name !== "challenge" && phase.name !== "final") return false;
    if (challengeRef.current?.finishing) return false;
    challengeRef.current = null;
    return true;
  });

  const onFrame = useEffectEvent((snap: FaceSnapshot | null) => {
    const now = monotonicNow();
    if (snap && snap.faces >= 1) lastSeenRef.current = now;

    // Indicador de giro: tu izquierda se ve a la izquierda. Si la cámara entrega
    // la imagen en espejo (se detecta en el primer giro), se corrige el sentido.
    if (meterRef.current) {
      const chm = challengeRef.current;
      const base = chm?.frames[0]?.yaw ?? 0;
      const yaw = (snap?.metrics.yaw ?? base) - base;
      const sign = chm?.flip === -1 ? -1 : 1;
      const pos = Math.max(4, Math.min(96, 50 - yaw * 120 * sign));
      meterRef.current.style.left = `${pos}%`;
      meterRef.current.style.opacity = snap ? "1" : "0.25";
    }

    if (phase.name === "idle") {
      if (now < restUntilRef.current) return;
      if (!snap) {
        presenceRef.current = 0;
        setHint("Acércate a la cámara para marcar");
        return;
      }
      if (snap.faces > 1) {
        presenceRef.current = 0;
        trackStuck(now, snap.metrics.size, "escaneo_varias_personas");
        setHint("Solo una persona a la vez frente a la cámara");
        return;
      }
      if (snap.metrics.size < 0.15) {
        presenceRef.current = 0;
        trackStuck(now, snap.metrics.size, "escaneo_lejos");
        setHint("Acércate un poco más");
        return;
      }
      if (Math.abs(snap.metrics.yaw) > 0.12 || snap.score < 0.6) {
        presenceRef.current = 0;
        trackStuck(now, snap.metrics.size, "escaneo_no_mira_de_frente");
        setHint("Mira de frente a la cámara");
        return;
      }
      presenceRef.current += 1;
      setHint("Quédate quieto un momento…");
      if (presenceRef.current >= PRESENCE_FRAMES) {
        presenceRef.current = 0;
        stuckRef.current = { ...stuckRef.current, seenAt: -Infinity };
        if (frontalRef.current) frontalIdentify(snap).catch((e) => scanFailed(e));
        else startChallenge().catch((e) => scanFailed(e));
      }
      return;
    }

    if (phase.name === "identified" && now - lastSeenRef.current > 5000) {
      // El empleado se fue sin confirmar: no se deja la marcación abierta.
      cancelIdentified();
      return;
    }

    if (phase.name === "pin" && !phase.sending && now - lastSeenRef.current > PIN_AWAY_MS) {
      leavePin(false);
      return;
    }

    const ch = challengeRef.current;
    if (!ch || (phase.name !== "challenge" && phase.name !== "final")) return;
    if (!snap) return;
    if (snap.faces > 1) {
      challengeRef.current = null;
      setPhase({
        name: "notice",
        tone: "error",
        title: "Solo una persona",
        message: "Se detectó más de un rostro durante la verificación. Vuelve a intentarlo solo.",
      });
      return;
    }

    const t = Math.round(now - ch.t0);
    const last = ch.frames[ch.frames.length - 1];
    if (ch.frames.length < LIVENESS.maxFrames - 5 && (!last || t - last.t >= 30)) {
      ch.frames.push({
        t,
        ear: Number(snap.metrics.ear.toFixed(4)),
        yaw: Number(snap.metrics.yaw.toFixed(4)),
        size: Number(snap.metrics.size.toFixed(4)),
      });
    }

    if (phase.name === "challenge") {
      // Misma lógica que verifica el servidor (giros relativos: sirve con cámaras en espejo).
      const progress = stepProgress(ch.steps, ch.frames);
      ch.flip = progress.flip;
      if (progress.done >= ch.steps.length) {
        // El servidor hará la verificación completa de la traza.
        setPhase({ name: "final", total: ch.steps.length + 1 });
      } else if (progress.done !== ch.stepIndex) {
        ch.stepIndex = progress.done;
        setPhase({ name: "challenge", steps: ch.steps, stepIndex: ch.stepIndex });
      } else {
        const delta = Math.abs(snap.metrics.yaw - (ch.frames[0]?.yaw ?? 0));
        setHint(delta > LIVENESS.turnThreshold * 0.5 ? "Un poco más…" : "");
      }
      return;
    }

    // Fase final: mirar de frente para la captura final.
    const yawBase = ch.frames.length ? ch.frames[0].yaw : 0;
    if (Math.abs(snap.metrics.yaw - yawBase) < 0.1) {
      ch.frontalCount += 1;
      if (ch.frontalCount >= 3) finishChallenge(snap).catch((e) => scanFailed(e));
    } else {
      ch.frontalCount = 0;
    }
  });

  // ---- Arranque: dispositivo → autorización del equipo → modelos → cámara ----
  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let stream: MediaStream | null = null;
    let busy = false;
    let watchId = 0;
    /** La cámara se está abriendo de nuevo: no se analiza ninguna imagen. */
    let reopening = false;
    let wakeLock: { release: () => Promise<void> } | null = null;
    let geo: LocationTracker | null = null;
    const pause = (ms: number) => new Promise((res) => window.setTimeout(res, ms));

    /** Recarga la página solo si el servidor responde (sin internet quedaría en blanco). */
    const reloadIfOnline = async () => {
      const online = await fetch("/api/kiosk/time", { cache: "no-store" }).then((r) => r.ok, () => false);
      if (online && !cancelled) window.location.reload();
    };

    /**
     * Carga el reconocimiento y abre la cámara. Si falla, lo explica en pantalla, avisa al
     * servidor (una vez por cada motivo distinto) y reintenta sola hasta lograrlo.
     */
    const startCamera = async (lost?: KioskProblem) => {
      const startedAt = monotonicNow();
      let reported = lost;
      for (let attempt = 1; !cancelled; attempt++) {
        try {
          if (!faceapiRef.current) {
            setPhase({ name: "boot", note: "Cargando reconocimiento facial…" });
            faceapiRef.current = await loadFaceApi();
          }
          if (cancelled || !videoRef.current) return null;
          setPhase({ name: "boot", note: "Abriendo la cámara…" });
          const opened = await openCamera(videoRef.current);
          if (cancelled) {
            stopCamera(opened);
            return null;
          }
          if (reported) reportProblem("recuperada", { attempt, seconds: Math.round((monotonicNow() - startedAt) / 1000) });
          return opened;
        } catch (e) {
          if (cancelled) return null;
          const camera = e instanceof CameraError ? e : null;
          const problem: KioskProblem = camera?.problem ?? "modelos";
          if (problem !== reported) {
            reported = problem;
            reportProblem(problem, { error: camera ? camera.browserError : (e as { name?: string } | null)?.name, attempt });
          }
          const wait = retryDelayMs(attempt);
          setPhase({
            name: "blocked",
            title: camera ? "La cámara no abre" : "No se pudo iniciar",
            message: `${camera?.message ?? "No se pudo cargar el reconocimiento facial. Revisa el internet del local."} Reintentando en ${wait / 1000} segundos…`,
          });
          await pause(wait);
          // Un archivo que no cargó puede quedar así hasta recargar la página.
          if (!camera && attempt >= 3) await reloadIfOnline();
        }
      }
      return null;
    };

    (async () => {
      const signals = deviceSignals();
      deviceRef.current = signals;
      const verdict = detectMobile(navigator.userAgent, null, signals);
      if (verdict.mobile) {
        setPhase({
          name: "blocked",
          title: "Dispositivo no permitido",
          message: "La marcación solo está permitida desde las computadoras del local, no desde celulares ni tablets.",
        });
        return;
      }

      setPhase({ name: "boot", note: "Verificando este equipo…" });
      geo = startLocation(() => void api("/api/kiosk/location", { device: signals, branchCode }), setLocationIssue);
      locationRef.current = geo;
      await geo.first(FIRST_LOCATION_MS);
      if (cancelled) return;
      let status = await api("/api/kiosk/status", { device: signals, branchCode });
      while (!cancelled && !status.ok && GEO_CODES.includes(String(status.data.code))) {
        setPhase({ name: "blocked", title: "Ubicación del equipo", message: `${String(status.data.message)} Reintentando…` });
        await new Promise((res) => window.setTimeout(res, 5_000));
        status = await api("/api/kiosk/status", { device: signals, branchCode });
      }
      if (cancelled) return;
      if (!status.ok) {
        const code = String(status.data.code ?? "");
        if (code === "ip_no_permitida" || code === "movil") return handleError(status);
        setPhase({
          name: "blocked",
          title: "Sin conexión con el servidor",
          message: `${String(status.data.message ?? "No se pudo verificar este equipo.")} Reintentando en 20 segundos…`,
        });
        window.setTimeout(() => window.location.reload(), 20_000);
        return;
      }
      setBranchName((status.data.branchName as string | null) ?? null);
      setDevMode(Boolean(status.data.devMode));
      frontalRef.current = Boolean(status.data.frontal);
      setFrontalMode(Boolean(status.data.frontal));

      stream = await startCamera();
      if (cancelled || !stream) return;
      try {
        const nav = navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release: () => Promise<void> }> } };
        wakeLock = (await nav.wakeLock?.request("screen")) ?? null;
      } catch {
        // la pantalla puede apagarse; no es crítico
      }
      setPhase({ name: "idle" });

      let failingSince: number | null = null;
      const loop = async () => {
        if (cancelled) return;
        const video = videoRef.current;
        const faceapi = faceapiRef.current;
        // Con la cámara cortada queda congelado el último cuadro: nunca se analiza.
        if (!busy && !reopening && faceapi && video && video.readyState >= 2 && cameraIsLive(video)) {
          busy = true;
          try {
            const snap = await detectFaces(faceapi, video);
            failingSince = null;
            if (!reopening) onFrame(snap);
          } catch (e) {
            // Un cuadro perdido no importa; si fallan todos, el kiosco no reconocería a nadie.
            const now = monotonicNow();
            failingSince ??= now;
            if (now - failingSince > DETECT_ERRORS_MS) {
              failingSince = now;
              reportProblem("deteccion", { error: (e as { name?: string } | null)?.name });
              await reloadIfOnline();
            }
          }
          busy = false;
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);

      // Vigila la cámara: si se desconecta o se congela, la vuelve a abrir sola.
      let watch = newCameraWatch(monotonicNow());
      watchId = window.setInterval(async () => {
        const video = videoRef.current;
        if (cancelled || reopening || !video) return;
        const now = monotonicNow();
        if (document.hidden) {
          // Ventana minimizada: el navegador pausa el video, no es una falla.
          watch = newCameraWatch(now);
          return;
        }
        if (video.paused) void video.play().catch(() => undefined);
        const seen = checkCamera(watch, now, cameraIsLive(video), video.currentTime);
        watch = seen.watch;
        if (!seen.problem || !releaseForCamera()) return;
        reopening = true;
        reportProblem(seen.problem);
        stopCamera(stream);
        stream = await startCamera(seen.problem);
        if (cancelled) return stopCamera(stream);
        presenceRef.current = 0;
        watch = newCameraWatch(monotonicNow());
        reopening = false;
        setPhase({ name: "idle" });
      }, 1_000);
    })();

    return () => {
      cancelled = true;
      geo?.stop();
      cancelAnimationFrame(raf);
      window.clearInterval(watchId);
      stopCamera(stream);
      // Salió de la pantalla a mitad de la confirmación: se cierra (y se borra su foto).
      const session = pinSessionRef.current;
      if (session) navigator.sendBeacon("/api/kiosk/pin/cancel", JSON.stringify({ session, device: deviceRef.current, branchCode }));
      void wakeLock?.release().catch(() => undefined);
    };
    // Se ejecuta una sola vez al montar el kiosco.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------------------------------------------------------------------
  // Render (solo interfaz: toda la lógica de cámara, prueba de vida y servidor está arriba)
  // ---------------------------------------------------------------------------
  const inChallenge = phase.name === "challenge" || phase.name === "final";
  // Después de reconocer la cara (opciones, permiso, aviso, registrando o éxito).
  const verified =
    phase.name === "identified" ||
    phase.name === "permission" ||
    phase.name === "reminder" ||
    phase.name === "tolerance" ||
    phase.name === "marking" ||
    phase.name === "success";
  const frameBorder = inChallenge || phase.name === "pin"
    ? "border-4 border-[#1747a6]"
    : verified
      ? "border-4 border-[#1f9d55]"
      : phase.name === "notice" && phase.tone === "error"
        ? "border-4 border-[#ec3013]"
        : "border-2 border-[#201e1d]";
  // Zona a la que hay que mirar en la barra de la bolita (Izquierda / Centro / Derecha).
  const currentStep = phase.name === "challenge" ? phase.steps[phase.stepIndex] : undefined;
  const targetZone: "L" | "C" | "R" | null =
    phase.name === "final"
      ? "C"
      : phase.name === "challenge"
        ? currentStep === "turn_left"
          ? "L"
          : currentStep === "turn_right"
            ? "R"
            : "C"
        : null;

  return (
    <div className="grid h-dvh min-h-[460px] flex-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-[#f3f2f2] text-[#201e1d] select-none">
      {/* Cabecera */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-[#201e1d] px-[clamp(20px,3vw,40px)] py-3">
        <div className="flex items-center gap-3">
          <div className="grid h-8 w-8 shrink-0 grid-cols-2" aria-hidden>
            <span className="bg-[#e8590c]" />
            <span className="bg-[#1747a6]" />
            <span className="bg-[#1747a6]" />
            <span className="bg-[#e8590c]" />
          </div>
          <div className="flex flex-col gap-px">
            <p className="text-xl leading-none font-extrabold tracking-[-0.02em]">
              <span className="text-[#e8590c]">Jerez</span>
              <span className="text-[#1747a6]">Cons</span>
            </p>
            <p className="text-[13px] font-medium text-[#55504d]">
              Control de asistencia{branchName ? ` · Sucursal ${branchName}` : ""}
              {devMode && (
                <span className="ml-2 bg-[#fde7da] px-1.5 py-0.5 text-[11px] font-bold tracking-wider text-[#a83d05]">
                  DEV_MODE
                </span>
              )}
            </p>
          </div>
        </div>
        <div className="flex items-baseline gap-3.5">
          <p className="text-sm font-medium text-[#55504d] first-letter:uppercase">{clock.date}</p>
          <p className="text-[28px] leading-none font-extrabold tracking-[-0.02em] tabular-nums">{clock.time}</p>
        </div>
      </header>

      <main className="grid min-h-0 auto-rows-[minmax(max-content,1fr)] grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] overflow-x-hidden overflow-y-auto">
        {/* Columna izquierda: cámara (siempre montada; se oculta si el equipo está bloqueado) */}
        <section
          className={`relative z-[1] flex px-[clamp(20px,3vw,40px)] py-[clamp(12px,3vh,32px)] shadow-[2px_0_0_#201e1d,0_2px_0_#201e1d] ${
            phase.name === "blocked" ? "hidden" : ""
          }`}
        >
          <div className={`relative min-h-[240px] flex-1 overflow-hidden bg-[#4a4644] transition-colors ${frameBorder}`}>
            <video ref={videoRef} className="absolute inset-0 h-full w-full -scale-x-100 object-cover" muted playsInline />
            {/* Guía ovalada */}
            <div className="pointer-events-none absolute top-[46%] left-1/2 aspect-[3/4] w-[min(42%,300px)] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border-[3px] border-dashed border-white/85" />

            {/* Barra de la bolita que sigue la cabeza */}
            {inChallenge && (
              <div className="pointer-events-none absolute right-4 bottom-4 left-4 grid h-12 grid-cols-3 border-2 border-[#201e1d] bg-white">
                <ZoneCell label="Izquierda" active={targetZone === "L"} align="start" />
                <ZoneCell label="Centro" active={targetZone === "C"} align="center" />
                <ZoneCell label="Derecha" active={targetZone === "R"} align="end" />
                <div
                  ref={meterRef}
                  className="absolute top-1/2 left-1/2 h-[26px] w-[26px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-[#1747a6] shadow-[0_0_0_2px_#1747a6]"
                />
              </div>
            )}

            {/* Capas de estado sobre el video */}
            {phase.name === "boot" && (
              <CameraOverlay icon={<IconCameraLine />}>{phase.note}</CameraOverlay>
            )}
            {(phase.name === "preparing" || phase.name === "verifying") && (
              <CameraOverlay icon={<Spinner />}>
                {phase.name === "preparing" ? "Preparando verificación…" : "Verificando identidad…"}
              </CameraOverlay>
            )}
            {((phase.name === "pinPhoto" && !phase.error) || phase.name === "refining") && (
              <div className="absolute bottom-4 left-4 flex items-center gap-2 bg-[#1747a6] px-3.5 py-2.5 text-sm font-extrabold tracking-[0.08em] text-white uppercase">
                <IconCameraLine className="h-5 w-5" strokeWidth={2.2} />
                {phase.name === "refining" ? "Verificando, no te muevas" : "Tomando tu foto"}
              </div>
            )}
            {phase.name === "marking" && (
              <CameraOverlay icon={<Spinner />}>Registrando {phase.label.toLowerCase()}…</CameraOverlay>
            )}
            {phase.name === "success" && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#1f9d55]/85">
                <div className="flex h-24 w-24 items-center justify-center border-2 border-[#201e1d] bg-white text-[#1f9d55] shadow-[6px_6px_0_#201e1d]">
                  <IconCheckLine className="h-14 w-14" strokeWidth={3} />
                </div>
              </div>
            )}
            {phase.name === "notice" && (
              <div
                className={`absolute inset-0 flex items-center justify-center ${
                  phase.tone === "error" ? "bg-[#ec3013]/80" : "bg-[#1747a6]/80"
                }`}
              >
                <div className="flex h-20 w-20 items-center justify-center border-2 border-[#201e1d] bg-white text-[#201e1d] shadow-[6px_6px_0_#201e1d]">
                  <IconAlertLine className="h-10 w-10" />
                </div>
              </div>
            )}
            {verified && phase.name !== "success" && phase.name !== "marking" && (
              <div className="absolute bottom-4 left-4 flex items-center gap-2 bg-[#1f9d55] px-3.5 py-2.5 text-sm font-extrabold tracking-[0.08em] text-white uppercase">
                <IconCheckLine />
                {phase.name === "identified" && phase.byPin ? "PIN y foto confirmados" : "Cara verificada"}
              </div>
            )}
          </div>
        </section>

        {/* Columna derecha: instrucciones o botones */}
        <section className="flex min-h-0 flex-col justify-center gap-[clamp(16px,3vh,28px)] overflow-y-auto px-[clamp(20px,3vw,48px)] py-[clamp(12px,3vh,48px)]">
          {locationIssue && (phase.name === "idle" || phase.name === "boot" || phase.name === "blocked") && (
            <div className="mx-auto w-full max-w-xl">
              <LocationNotice issue={locationIssue} onRequest={() => locationRef.current?.request()} />
            </div>
          )}

          {phase.name === "blocked" && (
            <div className="mx-auto w-full max-w-xl border-2 border-[#201e1d] bg-white p-8 shadow-[6px_6px_0_#201e1d]">
              <div className="flex h-16 w-16 items-center justify-center border-2 border-[#201e1d] bg-[#ec3013] text-white">
                <IconAlertLine />
              </div>
              <h1 className="mt-5 text-[clamp(26px,3.4vw,40px)] leading-tight font-extrabold tracking-[-0.02em]">{phase.title}</h1>
              <p className="mt-3 text-lg leading-snug text-[#55504d]">{phase.message}</p>
            </div>
          )}

          {phase.name === "boot" && (
            <Lead
              label="Preparando"
              title="Colócate frente a la cámara"
              text={
                frontalMode
                  ? "Pon la cara dentro del óvalo y mira de frente a la cámara."
                  : "Pon la cara dentro del óvalo."
              }
            />
          )}

          {phase.name === "idle" && (
            <Lead
              label="Registro facial"
              title={hint}
              text={
                frontalMode
                  ? "Pon la cara dentro del óvalo y mira de frente a la cámara."
                  : "Pon la cara dentro del óvalo. En unos segundos empieza la prueba de vida."
              }
            />
          )}

          {phase.name === "preparing" && <Lead label="Preparando" title="Preparando verificación…" />}

          {phase.name === "challenge" && (
            <StepPanel
              num={Math.min(phase.stepIndex + 1, phase.steps.length + 1)}
              total={phase.steps.length + 1}
              icon={currentStep === "turn_left" ? <IconArrowLeft className="h-11 w-11" /> : currentStep === "turn_right" ? <IconArrowRight className="h-11 w-11" strokeWidth={2.5} /> : <IconTarget />}
              title={currentStep ? STEP_LABEL[currentStep] : ""}
              hint={hint}
            />
          )}

          {phase.name === "final" && (
            <StepPanel num={phase.total} total={phase.total} icon={<IconTarget />} title="Ahora mira al centro, de frente" />
          )}

          {phase.name === "verifying" && <Lead label="Verificando" title="Verificando identidad…" />}

          {phase.name === "refining" && (
            <Lead label="Un momento" title="Mira de frente, no te muevas" text="Estamos verificando tu rostro otra vez." />
          )}

          {phase.name === "pin" && (
            <PinPanel
              digits={phase.digits}
              sending={phase.sending}
              error={phase.error}
              onDigits={(digits) => setPhase({ ...phase, digits, error: digits ? null : phase.error })}
              onSubmit={(pin) => void submitPin(phase.session, pin)}
              onCancel={() => leavePin(false)}
              onRetryFace={() => leavePin(true)}
            />
          )}

          {phase.name === "pinPhoto" && (
            <PinPhotoPanel error={phase.error} onRetry={() => void takePinPhoto(phase.session)} onCancel={() => leavePin(false)} />
          )}

          {phase.name === "identified" && (
            <div className="flex flex-col gap-[clamp(8px,1.8vh,20px)]">
              <div className="flex flex-col gap-1">
                <h2 className="text-[clamp(28px,min(4vw,6vh),56px)] leading-none font-extrabold tracking-[-0.03em]">
                  {frontalMode ? `Hola, ${phase.firstName}.` : `¡Hola, ${phase.firstName}!`}
                </h2>
                <p className="text-[clamp(16px,2.4vh,20px)] font-medium">
                  {frontalMode ? "¿Qué vas a hacer?" : "¿Qué vas a registrar?"}
                </p>
              </div>
              <ChoiceCountdown key={phase.ticket} seconds={phase.seconds} />
              <div className="grid grid-cols-2 gap-[clamp(8px,1.6vh,14px)] pr-2 pb-2">
                {phase.options.map((o) => (
                  <OptionButton
                    key={o.event}
                    option={o}
                    suggested={o.event === phase.suggested}
                    onChoose={() => void confirmMark(o.event)}
                  />
                ))}
                <button
                  type="button"
                  onClick={startPermission}
                  className={`col-span-full flex items-center justify-between gap-4 bg-[#1747a6] px-[18px] py-[clamp(8px,1.6vh,18px)] text-left text-white hover:bg-[#123a8a] active:bg-[#0e2e6e] ${PRESS} ${FOCUS}`}
                >
                  <span className="flex items-center gap-3.5">
                    <IconFileText />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-[clamp(18px,3vh,22px)] font-extrabold">Permiso</span>
                      <span className="text-sm opacity-90">Todo el día o por horas</span>
                    </span>
                  </span>
                  <IconArrowRight className="h-6 w-6 shrink-0" />
                </button>
              </div>
              <button
                type="button"
                onClick={cancelIdentified}
                className={`self-start text-[15px] font-semibold text-[#55504d] underline underline-offset-[3px] hover:text-[#e8590c] ${FOCUS}`}
              >
                No soy {phase.firstName} · cancelar
              </button>
            </div>
          )}

          {phase.name === "marking" && <Lead label="Registrando" title={`Registrando ${phase.label.toLowerCase()}…`} />}

          {phase.name === "success" && (
            <div className="flex flex-col gap-[clamp(10px,2vh,18px)]">
              <p className="text-[13px] font-bold tracking-[0.12em] text-[#1f9d55] uppercase">Registro exitoso</p>
              <h2 className="text-[clamp(30px,min(4vw,6.5vh),56px)] leading-none font-extrabold tracking-[-0.03em]">{phase.title}</h2>
              <p className="text-[clamp(44px,min(6vw,10vh),88px)] leading-none font-extrabold tracking-[-0.03em] tabular-nums">
                {phase.time}
              </p>
              <p className="text-xl font-medium">Gracias, {phase.firstName}</p>
              {phase.info && (
                <p
                  className={`max-w-xl border-2 border-[#201e1d] px-4 py-3 text-lg font-bold shadow-[4px_4px_0_#201e1d] ${
                    phase.warn ? "bg-[#ec3013] text-white" : "bg-white text-[#201e1d]"
                  }`}
                >
                  {phase.info}
                </p>
              )}
            </div>
          )}

          {phase.name === "notice" && (
            <div
              className={`max-w-xl border-2 border-[#201e1d] p-[clamp(18px,3vh,32px)] text-white shadow-[6px_6px_0_#201e1d] ${
                phase.tone === "error" ? "bg-[#ec3013]" : "bg-[#1747a6]"
              }`}
            >
              <h2 className="text-[clamp(26px,min(3.4vw,5.5vh),44px)] leading-tight font-extrabold tracking-[-0.02em]">{phase.title}</h2>
              <p className="mt-3 text-[clamp(16px,2.4vh,20px)] leading-snug">{phase.message}</p>
            </div>
          )}

          {phase.name === "reminder" && (
            <ForgotExitWarning
              firstName={phase.next.firstName}
              dayLabel={phase.dayLabel}
              seconds={FORGOT_EXIT_REMINDER_SECONDS}
            />
          )}

          {phase.name === "tolerance" && (
            <ToleranceChangeNotice
              firstName={phase.firstName}
              to={phase.notice.to}
              next={phase.notice.next}
              early={phase.notice.early}
              seconds={TOLERANCE_NOTICE_SECONDS}
              isEntry={phase.next.suggested === "ENTRADA"}
            />
          )}

          {phase.name === "permission" && (
            <PermissionPanel
              phase={phase}
              onChange={(patch) => setPhase({ ...phase, ...patch })}
              onSubmit={(kind) => void submitPermission(kind)}
              onCancel={cancelIdentified}
            />
          )}
        </section>
      </main>

      {/* Pie */}
      <footer className="flex flex-wrap items-center justify-between gap-4 border-t-2 border-[#201e1d] px-[clamp(20px,3vw,40px)] py-2.5">
        <Link
          href="/"
          className={`flex items-center gap-2 border-2 border-[#201e1d] bg-white px-3.5 py-2 text-[15px] font-bold text-[#201e1d] shadow-[4px_4px_0_#201e1d] transition-[background-color,translate,box-shadow] duration-100 hover:bg-[#fde7da] active:translate-x-[3px] active:translate-y-[3px] active:shadow-[1px_1px_0_#201e1d] ${FOCUS}`}
        >
          <IconArrowLeft />
          Volver al inicio
        </Link>
        <span className="max-w-[560px] text-[13px] text-[#55504d]">
          La hora registrada es la hora oficial del servidor. Tus datos biométricos se tratan conforme a la LOPDP.
        </span>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Piezas de interfaz (sin lógica)
// ---------------------------------------------------------------------------
const FOCUS = "focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-[#201e1d] focus-visible:outline-solid";
/** Botón con borde negro y sombra sólida que se hunde al pulsar. */
const PRESS =
  "cursor-pointer border-2 border-[#201e1d] shadow-[6px_6px_0_#201e1d] transition-[background-color,translate,box-shadow] duration-100 " +
  "active:translate-x-1 active:translate-y-1 active:shadow-[2px_2px_0_#201e1d] disabled:cursor-not-allowed disabled:opacity-50";

/** Una zona de la barra de la bolita; la zona a la que hay que mirar va en naranja claro. */
function ZoneCell({ label, active, align }: { label: string; active: boolean; align: "start" | "center" | "end" }) {
  const position =
    align === "start" ? "justify-start pl-3" : align === "end" ? "justify-end pr-3" : "justify-center border-x-2 border-[#201e1d]";
  return (
    <div
      className={`flex items-center text-xs font-bold tracking-[0.1em] uppercase ${position} ${active ? "bg-[#fde7da]" : "bg-white"}`}
    >
      {label}
    </div>
  );
}

function CameraOverlay({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 bg-[#201e1d]/55 p-6 text-center text-white">
      {icon}
      <p className="text-xl font-bold">{children}</p>
    </div>
  );
}

/** Bloque de texto de la columna derecha: etiqueta azul, título grande y texto opcional. */
function Lead({ label, title, text }: { label: string; title: string; text?: string }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] font-bold tracking-[0.12em] text-[#1747a6] uppercase">{label}</p>
      <h2 className="text-[clamp(30px,min(4vw,7vh),56px)] leading-none font-extrabold tracking-[-0.03em] text-balance">{title}</h2>
      {text && <p className="max-w-[420px] text-lg leading-[1.45] text-pretty">{text}</p>}
    </div>
  );
}

/** Paso de la prueba de vida: etiqueta, cuadro naranja con el ícono, instrucción y 3 barras. */
function StepPanel({
  num,
  total,
  icon,
  title,
  hint,
}: {
  num: number;
  total: number;
  icon: React.ReactNode;
  title: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-[clamp(16px,3vh,24px)]">
      <p className="text-[13px] font-bold tracking-[0.12em] text-[#1747a6] uppercase">
        Prueba de vida · Paso {num} de {total}
      </p>
      <div className="flex h-[clamp(64px,10vh,88px)] w-[clamp(64px,10vh,88px)] items-center justify-center border-2 border-[#201e1d] bg-[#e8590c] text-white shadow-[6px_6px_0_#201e1d]">
        {icon}
      </div>
      <h2 className="text-[clamp(34px,min(4vw,7vh),60px)] leading-none font-extrabold tracking-[-0.03em] text-balance">{title}</h2>
      <p className="min-h-7 text-xl font-bold text-[#1747a6]">{hint}</p>
      <div className="grid max-w-[420px] gap-2" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={`h-2.5 ${i < num - 1 ? "bg-[#1747a6]" : i === num - 1 ? "bg-[#e8590c]" : "bg-[#dcd9d7]"}`}
          />
        ))}
      </div>
    </div>
  );
}

/** Cuenta regresiva visible para elegir (el corte real lo hace el temporizador de fases). */
export function ChoiceCountdown({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const start = monotonicNow();
    const id = window.setInterval(() => {
      setLeft(Math.max(0, seconds - Math.floor((monotonicNow() - start) / 1000)));
    }, 250);
    return () => window.clearInterval(id);
  }, [seconds]);
  const urgent = left <= 5;
  return (
    <div className="flex flex-col gap-2">
      <p className={`text-[15px] font-bold ${urgent ? "text-[#ec3013]" : "text-[#e8590c]"}`}>
        Tienes {left} {left === 1 ? "segundo" : "segundos"} para elegir
      </p>
      <div className="h-2.5 border-2 border-[#201e1d] bg-[#dcd9d7] box-content">
        <div
          className={`h-full transition-[width] duration-300 ease-linear ${urgent ? "bg-[#ec3013]" : "bg-[#e8590c]"}`}
          style={{ width: `${(left / seconds) * 100}%` }}
        />
      </div>
    </div>
  );
}

type PermissionPhase = Extract<Phase, { name: "permission" }>;

/** Pantalla de permiso: "Todo el día" o "Por horas" (cuántas y desde qué hora). */
function PermissionPanel({
  phase,
  onChange,
  onSubmit,
  onCancel,
}: {
  phase: PermissionPhase;
  onChange: (patch: Partial<PermissionPhase>) => void;
  onSubmit: (kind: "dia_completo" | "horas") => void;
  onCancel: () => void;
}) {
  const validTime = /^\d{2}:\d{2}$/.test(phase.startTime);
  return (
    <div className="flex flex-col gap-[clamp(10px,2vh,20px)]">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center border-2 border-[#201e1d] bg-[#1747a6] text-white">
          <IconFileText />
        </span>
        <h2 className="text-[clamp(26px,min(3.6vw,6vh),48px)] leading-none font-extrabold tracking-[-0.03em]">
          Permiso · {phase.firstName}
        </h2>
      </div>
      {phase.step === "kind" ? (
        <>
          <p className="text-[clamp(16px,2.4vh,20px)] font-medium">¿De cuánto es tu permiso?</p>
          <div className="grid grid-cols-1 gap-[clamp(8px,1.6vh,14px)] pr-2 pb-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={phase.sending}
              onClick={() => onSubmit("dia_completo")}
              className={`flex flex-col items-start gap-1 bg-[#e8590c] px-[18px] py-[clamp(12px,2.4vh,24px)] text-left text-white hover:bg-[#d24f08] active:bg-[#a83d05] ${PRESS} ${FOCUS}`}
            >
              <span className="text-[clamp(20px,3.2vh,30px)] leading-[1.05] font-extrabold">
                {phase.sending ? "Registrando…" : "Todo el día"}
              </span>
              <span className="text-sm font-medium">No trabajas hoy</span>
            </button>
            <button
              type="button"
              disabled={phase.sending}
              onClick={() => onChange({ step: "hours" })}
              className={`flex flex-col items-start gap-1 bg-white px-[18px] py-[clamp(12px,2.4vh,24px)] text-left text-[#201e1d] hover:bg-[#fde7da] active:bg-[#f9cdb3] ${PRESS} ${FOCUS}`}
            >
              <span className="text-[clamp(20px,3.2vh,30px)] leading-[1.05] font-extrabold">Por horas</span>
              <span className="text-sm font-medium text-[#55504d]">Eliges cuántas y desde qué hora</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[clamp(16px,2.4vh,20px)] font-medium">¿Cuántas horas?</p>
          <div className="grid grid-cols-3 gap-2 pr-1 pb-1 sm:grid-cols-5">
            {PERMISSION_HOUR_OPTIONS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => onChange({ hours: h })}
                className={`border-2 border-[#201e1d] px-2 py-[clamp(6px,1.4vh,12px)] text-lg font-extrabold shadow-[3px_3px_0_#201e1d] transition-[background-color,translate,box-shadow] duration-100 active:translate-x-0.5 active:translate-y-0.5 active:shadow-[1px_1px_0_#201e1d] ${FOCUS} ${
                  phase.hours === h ? "bg-[#e8590c] text-white" : "bg-white text-[#201e1d] hover:bg-[#fde7da]"
                }`}
              >
                {formatPermissionHours(h)}
              </button>
            ))}
          </div>
          <label className="flex flex-wrap items-center gap-3 text-[clamp(16px,2.4vh,20px)] font-medium">
            ¿A qué hora empieza?
            <input
              type="time"
              value={phase.startTime}
              onChange={(e) => onChange({ startTime: e.target.value })}
              className={`border-2 border-[#201e1d] bg-white px-3 py-1.5 text-2xl font-bold tabular-nums ${FOCUS}`}
            />
          </label>
          {phase.hours && validTime && (
            <p className="text-lg font-bold text-[#1747a6]">
              Permiso de {formatPermissionHours(phase.hours)}: de {phase.startTime} a {permissionEnd(phase.startTime, phase.hours)}
            </p>
          )}
          <button
            type="button"
            disabled={!phase.hours || !validTime || phase.sending}
            onClick={() => onSubmit("horas")}
            className={`mr-2 mb-2 bg-[#e8590c] px-6 py-[clamp(10px,2vh,18px)] text-[clamp(20px,3vh,28px)] font-extrabold text-white hover:bg-[#d24f08] active:bg-[#a83d05] ${PRESS} ${FOCUS}`}
          >
            {phase.sending ? "Registrando…" : "Registrar permiso"}
          </button>
        </>
      )}
      <button
        type="button"
        onClick={() => (phase.step === "hours" ? onChange({ step: "kind" }) : onCancel())}
        className={`self-start text-[15px] font-semibold text-[#55504d] underline underline-offset-[3px] hover:text-[#e8590c] ${FOCUS}`}
      >
        {phase.step === "hours" ? "← Atrás" : "Cancelar"}
      </button>
    </div>
  );
}

const timeOnly = new Intl.DateTimeFormat("es-EC", {
  timeZone: "America/Guayaquil",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Botón de una opción: elegible (sugerida en naranja), ya marcada (✓ hora) o ya no disponible. */
export function OptionButton({
  option,
  suggested,
  onChoose,
}: {
  option: KioskOption;
  suggested: boolean;
  onChoose: () => void;
}) {
  const text = "text-[clamp(18px,3.2vh,30px)] leading-[1.05] font-extrabold";
  const pad = "px-[18px] py-[clamp(8px,2vh,22px)]";
  if (option.status === "done") {
    return (
      <div className={`flex flex-col items-start gap-1.5 border-2 border-[#201e1d] bg-[#e9e7e6] text-left ${pad}`}>
        <span className={`${text} text-[#55504d]`}>{option.label}</span>
        <span className="flex items-center gap-1 text-sm font-bold text-[#1f9d55]">
          <IconCheckLine className="h-4 w-4" /> {option.at ? timeOnly.format(new Date(option.at)) : ""}
        </span>
      </div>
    );
  }
  if (option.status === "locked") {
    // Bloqueado por el orden obligatorio (no se puede pulsar).
    return (
      <div
        aria-disabled="true"
        className={`flex flex-col items-start gap-1.5 border-2 border-[#9b9592] bg-[#dcd9d7] text-left text-[#7a7370] ${pad}`}
      >
        <span className={text}>{option.label}</span>
        <span className="flex items-center gap-1.5 text-sm font-bold">
          <IconLock /> {option.note ?? "Bloqueado"}
        </span>
      </div>
    );
  }
  if (option.status === "unavailable") {
    return (
      <div className={`flex flex-col items-start gap-1.5 border-2 border-dashed border-[#9b9592] text-left text-[#9b9592] ${pad}`}>
        <span className={text}>{option.label}</span>
        <span className="text-sm font-medium">Ya no disponible hoy</span>
      </div>
    );
  }
  if (suggested) {
    return (
      <button
        type="button"
        onClick={onChoose}
        autoFocus
        className={`flex flex-col items-start gap-1.5 bg-[#e8590c] text-left text-white outline-none hover:bg-[#d24f08] active:bg-[#a83d05] ${pad} ${PRESS}`}
      >
        <span className={text}>{option.label}</span>
        <span className="bg-white px-2 py-0.5 text-xs font-extrabold tracking-[0.08em] text-[#201e1d] uppercase">Sugerido</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onChoose}
      className={`bg-white text-left text-[#201e1d] hover:bg-[#fde7da] active:bg-[#f9cdb3] ${text} ${pad} ${PRESS} ${FOCUS}`}
    >
      {option.label}
    </button>
  );
}

/** Indicador de carga cuadrado (sin esquinas redondeadas). */
function Spinner() {
  return <span className="inline-block h-9 w-9 animate-spin border-4 border-white/30 border-t-white" aria-hidden />;
}
