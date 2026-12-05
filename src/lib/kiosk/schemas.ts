import { z } from "zod";
import { LIVENESS } from "@/lib/face/liveness";
import { EVENT_ORDER } from "@/lib/attendance/events";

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
 * Entrada automática (sucursales con entrada sin prueba de vida): solo capturas del rostro
 * de frente. No usa el reto de giros: el servidor crea su propio ticket de un solo uso.
 */
export const entryBodySchema = z.object({
  descriptors: z.array(descriptorSchema).min(2).max(3),
  thumbnail: z.string().max(90_000).optional(),
  scene: z.string().max(135_000).optional(),
  device: deviceSchema,
  branchCode: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
});
