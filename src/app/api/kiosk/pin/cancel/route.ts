import { NextResponse } from "next/server";
import { removeEvidence } from "@/lib/evidence";
import { kioskGuard, readJsonBody } from "@/lib/kiosk/guard";
import { pinCancelBodySchema } from "@/lib/kiosk/schemas";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logError } from "@/lib/log";

/**
 * El trabajador canceló, se fue o se acabó el tiempo: cierra la confirmación y borra la foto
 * si ya se había tomado y no se usó en ninguna marcación.
 */
export async function POST(req: Request) {
  const parsed = pinCancelBodySchema.safeParse(await readJsonBody(req, 4_000));
  const g = await kioskGuard(req, {
    route: "pin-cancel",
    perMinute: 40,
    device: parsed.success ? parsed.data.device : undefined,
    devBranchCode: parsed.success ? parsed.data.branchCode : undefined,
    logFailures: false,
  });
  if (!g.ok) return g.response;
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });
  const { data, error } = await supabaseAdmin().rpc("kiosk_pin_cancel", {
    p_session_id: parsed.data.session,
    p_ip: g.ctx.ip,
    p_user_agent: g.ctx.userAgent,
  });
  if (error) logError("kiosk-pin-cancelar", error);
  await removeEvidence(data ?? []);
  return NextResponse.json({ ok: !error });
}
