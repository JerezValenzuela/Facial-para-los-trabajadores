import "server-only";
import { EVENT_LABEL } from "@/lib/attendance/events";
import { signedEvidenceUrls } from "@/lib/evidence";
import { logError } from "@/lib/log";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/time";
import type { PinState } from "./state";

export type IdentityWorker = {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  position: string;
  photoUrl: string | null;
  face: "registrado" | "pendiente" | "sin_consentimiento";
  pin: PinState;
  /** Tiene un PIN guardado (aunque esté desactivado). */
  hasPin: boolean;
  pinSetAt: string | null;
  lockedUntil: string | null;
  /** Personas con rostro parecido que un administrador confirmó como diferentes. */
  similarTo: string[];
};

/** Estado del PIN de cada trabajador ACTIVO, o null si falta aplicar la migración. Llamar solo tras validar al admin. */
export async function loadIdentityOverview(): Promise<IdentityWorker[] | null> {
  const { data, error } = await supabaseAdmin().rpc("admin_pin_overview");
  if (error) {
    logError("pin-resumen", error);
    return null;
  }
  const rows = (data ?? []).filter((r) => r.active);
  const urls = await signedEvidenceUrls(rows.map((r) => r.last_photo ?? "").filter(Boolean));
  return rows.map((r) => ({
    id: r.employee_id,
    name: r.full_name,
    branchId: r.branch_id,
    branchName: r.branch_name,
    position: r.position,
    photoUrl: r.last_photo ? urls[r.last_photo] ?? null : null,
    face: !r.has_consent ? "sin_consentimiento" : r.templates > 0 ? "registrado" : "pendiente",
    pin: !r.pin_enabled ? "deshabilitado" : !r.pin_configured ? "pendiente" : r.locked_until ? "bloqueado" : "configurado",
    hasPin: r.pin_configured,
    pinSetAt: r.pin_set_at ? formatDateTime(r.pin_set_at) : null,
    lockedUntil: r.locked_until,
    similarTo: r.similar_names,
  }));
}

export type PinMark = {
  id: string;
  employeeId: string;
  name: string;
  branchName: string;
  when: string;
  workDate: string;
  event: string;
  photoUrl: string | null;
  sceneUrl: string | null;
};

/** Últimas marcaciones confirmadas con PIN, con su foto. */
export async function loadRecentPinMarks(limit = 12): Promise<PinMark[]> {
  const { data, error } = await supabaseAdmin()
    .from("attendance_events")
    .select("id, employee_id, event_type, occurred_at, work_date, evidence_path, scene_path, employees(full_name), branches(name)")
    .eq("identification_method", "pin_foto")
    .order("occurred_at", { ascending: false })
    .limit(limit);
  if (error) {
    logError("pin-marcaciones", error);
    return [];
  }
  const urls = await signedEvidenceUrls((data ?? []).flatMap((e) => [e.evidence_path ?? "", e.scene_path ?? ""]).filter(Boolean));
  return (data ?? []).map((e) => ({
    id: e.id,
    employeeId: e.employee_id,
    name: (e.employees as { full_name: string } | null)?.full_name ?? "—",
    branchName: (e.branches as { name: string } | null)?.name ?? "—",
    when: formatDateTime(e.occurred_at),
    workDate: e.work_date,
    event: EVENT_LABEL[e.event_type],
    photoUrl: e.evidence_path ? urls[e.evidence_path] ?? null : null,
    sceneUrl: e.scene_path ? urls[e.scene_path] ?? null : null,
  }));
}
