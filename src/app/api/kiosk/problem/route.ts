import { NextResponse } from "next/server";
import { problemBodySchema } from "@/lib/kiosk/schemas";
import { kioskGuard, logFailedAttempt, readJsonBody } from "@/lib/kiosk/guard";

/**
 * El kiosco avisa que la cámara (o el reconocimiento) falló, se recuperó, o que alguien
 * estuvo delante sin poder escanearse. Solo diagnóstico: motivo, intento y segundos.
 * No recibe fotos, rostros ni nombres, y no registra ninguna asistencia.
 */
export async function POST(req: Request) {
  const parsed = problemBodySchema.safeParse(await readJsonBody(req, 4_000));
  const g = await kioskGuard(req, {
    route: "problem",
    perMinute: 6,
    device: parsed.success ? parsed.data.device : undefined,
    devBranchCode: parsed.success ? parsed.data.branchCode : undefined,
    logFailures: false,
  });
  if (!g.ok) return g.response;
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });

  const { problem, error, attempt, seconds } = parsed.data;
  await logFailedAttempt({
    reason: "datos_invalidos",
    ip: g.ctx.ip,
    userAgent: g.ctx.userAgent,
    branchId: g.ctx.branchId,
    details: {
      equipo: problem,
      ...(error ? { error } : {}),
      ...(attempt ? { intento: attempt } : {}),
      ...(seconds !== undefined ? { segundos: seconds } : {}),
    },
  });
  return NextResponse.json({ ok: true });
}
