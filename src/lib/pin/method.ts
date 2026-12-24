import "server-only";
import type { AdminSession } from "@/lib/auth";
import { METHOD_LABEL, METHOD_UNKNOWN, REASON_LABEL_ID } from "./state";

type Row = { identification_method: string | null; identification_reason: string | null };

/**
 * Método de identificación de cada marcación (y del permiso) de un día. Es una consulta aparte
 * a propósito: si la migración 0022 no está aplicada, las fotos del día se siguen viendo.
 */
export async function identificationMethods(supabase: AdminSession["supabase"], employeeId: string, date: string): Promise<Map<string, Row>> {
  const [{ data: events }, { data: permission }] = await Promise.all([
    supabase.from("attendance_events").select("event_type, identification_method, identification_reason").eq("employee_id", employeeId).eq("work_date", date),
    supabase.from("permissions").select("identification_method, identification_reason").eq("employee_id", employeeId).eq("work_date", date).maybeSingle(),
  ]);
  const out = new Map<string, Row>((events ?? []).map((e) => [e.event_type as string, e]));
  if (permission) out.set("PERMISO", permission);
  return out;
}

export function identification(row: Row | undefined): { method: string; methodReason: string | null } {
  return {
    method: row?.identification_method ? METHOD_LABEL[row.identification_method] ?? row.identification_method : METHOD_UNKNOWN,
    methodReason: row?.identification_reason ? REASON_LABEL_ID[row.identification_reason] ?? row.identification_reason : null,
  };
}
