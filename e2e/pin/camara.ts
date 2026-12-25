/**
 * Cámara controlable para las pruebas: reemplaza getUserMedia por un lienzo que dibuja fotos de
 * muestra (las que trae la librería facial). El detector y el reconocimiento son los REALES.
 */
import type { Page } from "@playwright/test";
import sharp from "sharp";

const DEMO = "node_modules/@vladmandic/face-api/demo";
const crop = async (file: string, left: number, top: number, width: number) => {
  const height = Math.round(width * 0.75);
  const b = await sharp(`${DEMO}/${file}`).extract({ left, top, width, height }).resize(640, 480).jpeg({ quality: 90 }).toBuffer();
  return `data:image/jpeg;base64,${b.toString("base64")}`;
};

export type Scene = "personaA" | "personaB" | "dos" | "nadie" | "negra";
export async function scenes(): Promise<Record<Scene, string>> {
  const flat = async (background: string) =>
    `data:image/jpeg;base64,${(await sharp({ create: { width: 640, height: 480, channels: 3, background } }).jpeg().toBuffer()).toString("base64")}`;
  return {
    personaA: await crop("sample5.jpg", 634, 80, 440),
    personaB: await crop("sample1.jpg", 662, 370, 560),
    dos: await crop("sample6.jpg", 1120, 180, 700),
    nadie: await crop("sample6.jpg", 0, 0, 200),
    negra: await flat("black"),
  };
}

export async function installCamera(page: Page, images: Record<Scene, string>, first: Scene) {
  await page.addInitScript(
    ({ images, first }) => {
      const w = window as unknown as { __cam: { scene: string; off: boolean; stream: MediaStream | null } };
      w.__cam = { scene: first, off: false, stream: null };
      const loaded: Record<string, HTMLImageElement> = {};
      for (const [k, src] of Object.entries(images)) {
        const i = new Image();
        i.src = src as string;
        loaded[k] = i;
      }
      navigator.mediaDevices.getUserMedia = async () => {
        if (w.__cam.off) throw Object.assign(new Error("sin cámara"), { name: "NotFoundError" });
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 480;
        const ctx = canvas.getContext("2d")!;
        const draw = () => {
          // Movimiento mínimo, como una persona quieta frente a la cámara.
          const t = performance.now() / 700;
          const img = loaded[w.__cam.scene];
          if (img?.complete) ctx.drawImage(img, -4 + Math.sin(t) * 2, -4 + Math.cos(t * 1.3) * 2, 648, 488);
        };
        draw();
        window.setInterval(draw, 60);
        w.__cam.stream = canvas.captureStream(20);
        return w.__cam.stream;
      };
    },
    { images, first },
  );
}
export const show = (page: Page, scene: Scene) => page.evaluate((s) => void ((window as unknown as { __cam: { scene: string } }).__cam.scene = s), scene);

/** Como desenchufar la cámara: la pista termina y queda congelado el último cuadro. */
export const unplug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __cam: { stream: MediaStream } }).__cam.stream.getVideoTracks().forEach((t) => t.stop()));

/** Descriptor real de una foto, calculado en el navegador con los mismos modelos y opciones. */
export async function descriptorOf(page: Page, dataUrl: string): Promise<{ faces: number; yaw: number; descriptor: number[] }> {
  if (!(await page.evaluate(() => "faceapi" in window))) {
    await page.addScriptTag({ path: "node_modules/@vladmandic/face-api/dist/face-api.js" });
    await page.evaluate(async () => {
      const f = (window as unknown as { faceapi: typeof import("@vladmandic/face-api") }).faceapi;
      await Promise.all([f.nets.tinyFaceDetector.loadFromUri("/models"), f.nets.faceLandmark68Net.loadFromUri("/models"), f.nets.faceRecognitionNet.loadFromUri("/models")]);
    });
  }
  return page.evaluate(async (src) => {
    const f = (window as unknown as { faceapi: typeof import("@vladmandic/face-api") }).faceapi;
    const img = await f.fetchImage(src);
    const all = await f.detectAllFaces(img, new f.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 })).withFaceLandmarks().withFaceDescriptors();
    // Mismo cálculo de giro que usa el kiosco (nariz respecto al centro de los ojos).
    const p = all[0]?.landmarks.positions;
    const yaw = p ? (p[30].x - (p[36].x + p[45].x) / 2) / Math.hypot(p[36].x - p[45].x, p[36].y - p[45].y) : 0;
    return { faces: all.length, yaw, descriptor: all[0] ? Array.from(all[0].descriptor) : [] };
  }, dataUrl);
}
