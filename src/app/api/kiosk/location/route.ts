import { NextResponse } from "next/server";
import { challengeBodySchema } from "@/lib/kiosk/schemas";
import { kioskGuard, readJsonBody } from "@/lib/kiosk/guard";

/**
 * La computadora del local reporta su ubicación (va en la cabecera). La guarda
 * kioskGuard; aquí no se registra ninguna asistencia.
 */
export async function POST(req: Request) {
  const body = challengeBodySchema.safeParse(await readJsonBody(req, 4_000));
  const g = await kioskGuard(req, {
    route: "location",
    perMinute: 10,
    device: body.success ? body.data.device : undefined,
    devBranchCode: body.success ? body.data.branchCode : undefined,
    logFailures: false,
  });
  if (!g.ok) return g.response;
  return NextResponse.json({ ok: true });
}
