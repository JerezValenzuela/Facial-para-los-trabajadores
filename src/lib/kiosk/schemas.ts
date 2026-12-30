import { z } from "zod";
import { LIVENESS } from "@/lib/face/liveness";
import { EVENT_ORDER } from "@/lib/attendance/events";
import { KIOSK_PROBLEMS } from "@/lib/kiosk/camera-watch";

export const deviceSchema = z
  .object({
    maxTouchPoints: z.number().int().min(0).max(64).optional(),
    screenWidth: z.number().int().min(0).max(20000).optional(),
    screenHeight: z.number().int().min(0).max(20000).optional(),
    coarsePointer: z.boolean().optional(),
    canHover: z.boolean().optional(),
  })
  .optional();

export const challengeBodySchema = z.object({
  device: deviceSchema,
  branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
});

const frameSchema = z.object({
  t: z.number().finite().min(0).max(120_000),
  ear: z.number().finite(),
  yaw: z.number().finite(),
  size: z.number().finite(),
});

const descriptorSchema = z.array(z.number().finite().min(-2).max(2)).length(128);

export const identifyBodySchema = z.object({
  challengeId: z.uuid(),
  frames: z.array(frameSchema).min(1).max(LIVENESS.maxFrames),
  descriptors: z.array(descriptorSchema).min(2).max(3),
  thumbnail: z.string().max(90_000).optional(),
  /** Foto completa de la escena (para verificar que la marcación fue en el local). */
  scene: z.string().max(135_000).optional(),
  device: deviceSchema,
  branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
});

export const abortBodySchema = z.object({
  challengeId: z.uuid(),
  reason: z.enum(["tiempo_agotado", "sin_mirar_al_centro"]),
  stepIndex: z.number().int().min(0).max(5),
  frames: z.array(frameSchema).max(LIVENESS.maxFrames),
  device: deviceSchema,
  branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
});

/** Falla de cámara o de escaneo en el kiosco (solo diagnóstico, sin fotos ni rostros). */
export const problemBodySchema = z.object({
  problem: z.enum(KIOSK_PROBLEMS),
  /** Nombre técnico del error del navegador (ej. NotReadableError). */
  error: z.string().regex(/^[A-Za-z]{1,40}$/).optional(),
  attempt: z.number().int().min(1).max(100_000).optional(),
  seconds: z.number().int().min(0).max(1_000_000).optional(),
  device: deviceSchema,
  branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
});

export const permissionBodySchema = z
  .object({
    ticket: z.uuid(),
    kind: z.enum(["dia_completo", "horas"]),
    /** Horas de permiso (múltiplos de media hora). */
    hours: z.number().min(0.5).max(12).multipleOf(0.5).optional(),
    /** Hora de inicio del permiso ese día, HH:MM. */
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    device: deviceSchema,
    branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
  })
  .refine((b) => b.kind === "dia_completo" || (b.hours !== undefined && b.startTime !== undefined), {
    message: "Para un permiso por horas se necesitan las horas y la hora de inicio.",
  });

export const markBodySchema = z.object({
  ticket: z.uuid(),
  eventType: z.enum(EVENT_ORDER as unknown as [string, ...string[]]),
  device: deviceSchema,
  branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
});

/**
 * Identificación de frente (sucursales sin reto de giros, hoy Pucará): solo capturas del
 * rostro. El servidor crea su propio ticket; la marcación se confirma con el botón.
 */
export const frontalBodySchema = z.object({
  descriptors: z.array(descriptorSchema).min(2).max(3),
  thumbnail: z.string().max(90_000).optional(),
  scene: z.string().max(135_000).optional(),
  device: deviceSchema,
  branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
});

// ---------------------------------------------------------------------------
// PIN de respaldo (rostro ambiguo). El PIN solo viaja en el cuerpo de la petición (HTTPS).
// ---------------------------------------------------------------------------
const pinBase = {
  session: z.uuid(),
  device: deviceSchema,
  branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
};
/** Capturas extra para intentar reconocer sin PIN. */
export const pinRefineBodySchema = z.object({
  ...pinBase,
  descriptors: z.array(descriptorSchema).length(3),
  thumbnail: z.string().max(90_000).optional(),
  scene: z.string().max(135_000).optional(),
});
export const pinVerifyBodySchema = z.object({ ...pinBase, pin: z.string().regex(/^[0-9]{4}$/) });
/** Foto de respaldo: obligatoria, con el rostro (para comprobar que es la misma persona). */
export const pinPhotoBodySchema = z.object({
  ...pinBase,
  descriptors: z.array(descriptorSchema).length(2),
  thumbnail: z.string().min(200).max(90_000),
  scene: z.string().min(200).max(135_000),
});
export const pinCancelBodySchema = z.object(pinBase);
