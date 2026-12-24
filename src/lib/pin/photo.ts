import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { decodeJpegDataUrl, SCENE_MAX_BYTES } from "@/lib/evidence";
import { logError } from "@/lib/log";

/**
 * Límites para rechazar una foto negra, blanca o vacía. Medidos con las 2.685 fotos reales
 * guardadas hasta el 24/12/2026: la más oscura tiene brillo medio 10,7 y la más plana una
 * desviación de 18. Una imagen negra o de un solo color está cerca de 0.
 */
const MIN_BRIGHTNESS = 5;
const MIN_CONTRAST = 8;

async function looksReal(jpeg: Buffer, minWidth: number, minHeight: number): Promise<boolean> {
  const image = sharp(jpeg, { failOn: "error", limitInputPixels: 4_000_000 });
  const { format, width, height } = await image.metadata();
  if (format !== "jpeg" || width < minWidth || height < minHeight) return false;
  const { channels } = await image.greyscale().stats();
  return channels[0].mean >= MIN_BRIGHTNESS && channels[0].stdev >= MIN_CONTRAST;
}

export type PinPhoto = { face: Buffer; scene: Buffer; sha256: string };

/** Foto obligatoria del PIN: rostro + escena completa, decodificadas y con contenido real. */
export async function readPinPhoto(thumbnail: string, scene: string): Promise<PinPhoto | null> {
  const face = decodeJpegDataUrl(thumbnail);
  const full = decodeJpegDataUrl(scene, SCENE_MAX_BYTES);
  if (!face || !full) return null;
  try {
    const [faceOk, sceneOk] = await Promise.all([looksReal(face, 120, 120), looksReal(full, 320, 180)]);
    if (!faceOk || !sceneOk) return null;
  } catch (e) {
    logError("pin-foto", e);
    return null;
  }
  return { face, scene: full, sha256: createHash("sha256").update(full).digest("hex") };
}
