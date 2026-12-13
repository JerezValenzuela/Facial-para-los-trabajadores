import { NextResponse } from "next/server";
import { markBodySchema } from "@/lib/kiosk/schemas";
import { type FailedReason, kioskError, kioskGuard, logFailedAttempt, readJsonBody } from "@/lib/kiosk/guard";
import type { AttendanceEventType } from "@/lib/attendance/events";
import { markResult } from "@/lib/kiosk/mark-result";
import { businessCode, friendlyDbError } from "@/lib/db-errors";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logError } from "@/lib/log";

const REASON_BY_CODE: Record<string, FailedReason> = {
  FUERA_DE_ORDEN: "fuera_de_orden",
  COOLDOWN: "cooldown",
  JORNADA_COMPLETA: "jornada_completa",
  EMPLEADO_INACTIVO: "empleado_inactivo",
  TICKET_INVALIDO: "reto_invalido",
  TICKET_USADO: "reto_invalido",
  TICKET_EXPIRADO: "reto_invalido",
  TICKET_IP: "reto_invalido",
  // Calendario laboral (el código exacto queda en details.codigo).
  SUCURSAL_CERRADA: "fuera_de_orden",
  SUCURSAL_NO_AUTORIZADA: "fuera_de_orden",
};

/**
 * Confirma la marcación con el ticket de identificación.
 * La función de BD aplica de forma ATÓMICA: ticket válido, misma IP, orden
 * estricto, cooldown y hora oficial del servidor.
 */
export async function POST(req: Request) {
  const parsed = markBodySchema.safeParse(await readJsonBody(req, 4_000));
  const g = await kioskGuard(req, {
    route: "mark",
    perMinute: 20,
    device: parsed.success ? parsed.data.device : undefined,
    devBranchCode: parsed.success ? parsed.data.branchCode : undefined,
  });
  if (!g.ok) return g.response;
  const { ctx } = g;
  if (!parsed.success) {
    await logFailedAttempt({ reason: "datos_invalidos", ip: ctx.ip, userAgent: ctx.userAgent, branchId: ctx.branchId });
    return kioskError(400, "datos_invalidos", "Datos inválidos. Intenta de nuevo.");
  }

  const db = supabaseAdmin();
  const eventType = parsed.data.eventType as AttendanceEventType;
  const { data, error } = await db.rpc("kiosk_register_attendance", {
    p_challenge_id: parsed.data.ticket,
    p_event_type: eventType,
    p_ip: ctx.ip,
    p_ticket_ttl_seconds: 90,
  });

  if (error || !data?.[0]) {
    const code = businessCode(error);
    if (!code) logError("kiosk-mark", error);
    const { data: ch } = await db
      .from("kiosk_challenges")
      .select("employee_id")
      .eq("id", parsed.data.ticket)
      .maybeSingle();
    await logFailedAttempt({
      reason: (code && REASON_BY_CODE[code]) || "datos_invalidos",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      branchId: ctx.branchId,
      employeeId: ch?.employee_id ?? null,
      details: { codigo: code ?? "error", evento: eventType },
    });
    return kioskError(409, (code ?? "error").toLowerCase(), friendlyDbError(error, "No se pudo registrar la marcación."));
  }

  return NextResponse.json(await markResult(data[0], eventType));
}
