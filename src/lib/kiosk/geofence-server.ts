import "server-only";
import {
  GEO_HEADER,
  evaluateGeofence,
  parseGeoHeader,
  type GeoPoint,
  type GeoReading,
  type GeoResult,
} from "@/lib/kiosk/geofence";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logError } from "@/lib/log";

type Config = { mode: "apagado" | "medir" | "bloquear"; radiusM: number; maxAccuracyM: number; points: GeoPoint[] };

let cache: { value: Config; at: number } | null = null;
const TTL_MS = 15_000;

/**
 * Configuración de la cerca. Si no se puede leer devuelve null y NO se bloquea a
 * nadie: un fallo de la cerca nunca debe impedir marcar.
 */
async function loadConfig(): Promise<Config | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    const db = supabaseAdmin();
    const [fence, branches] = await Promise.all([
      db.from("kiosk_geofence").select("mode, radius_m, max_accuracy_m").eq("id", 1).maybeSingle(),
      db.from("branches").select("id, latitude, longitude").eq("active", true),
    ]);
    if (fence.error || branches.error || !fence.data) {
      logError("kiosk-cerca", fence.error ?? branches.error ?? new Error("sin configuración"));
      return null;
    }
    const value: Config = {
      mode: fence.data.mode as Config["mode"],
      radiusM: fence.data.radius_m,
      maxAccuracyM: fence.data.max_accuracy_m,
      points: (branches.data ?? []).flatMap((b) =>
        b.latitude === null || b.longitude === null ? [] : [{ id: b.id, latitude: b.latitude, longitude: b.longitude }],
      ),
    };
    cache = { value, at: Date.now() };
    return value;
  } catch (e) {
    logError("kiosk-cerca", e);
    return null;
  }
}

async function record(input: {
  route: string;
  ip: string;
  userAgent: string;
  branchId: string | null;
  reading: GeoReading;
  result: GeoResult;
  mode: string;
  allowed: boolean;
}): Promise<void> {
  const { reading, result } = input;
  const ok = reading.status === "ok" ? reading : null;
  try {
    const { error } = await supabaseAdmin()
      .from("kiosk_locations")
      .insert({
        route: input.route,
        branch_id: input.branchId,
        nearest_branch_id: result.nearestId,
        ip: input.ip,
        user_agent: input.userAgent.slice(0, 400),
        geo_status: reading.status,
        latitude: ok?.latitude ?? null,
        longitude: ok?.longitude ?? null,
        accuracy_m: ok?.accuracyM ?? null,
        age_s: ok?.ageS ?? null,
        distance_m: result.distanceM,
        verdict: result.verdict,
        mode: input.mode,
        allowed: input.allowed,
      });
    if (error) logError("kiosk-ubicacion", error);
  } catch (e) {
    logError("kiosk-ubicacion", e);
  }
}

export type GeoBlock = { code: "sin_ubicacion" | "ubicacion_dudosa" | "fuera_de_zona"; message: string };

function blockFor(result: GeoResult, reading: GeoReading, radiusM: number): GeoBlock {
  if (result.verdict === "fuera") {
    return {
      code: "fuera_de_zona",
      message: `Este equipo está a ${Math.round(result.distanceM ?? 0)} m de la ferretería. Solo se puede marcar a menos de ${radiusM} m.`,
    };
  }
  if (result.verdict === "dudoso") {
    const accuracy = reading.status === "ok" ? ` (precisión ±${Math.round(reading.accuracyM)} m)` : "";
    return {
      code: "ubicacion_dudosa",
      message: `No se pudo confirmar que este equipo está en la ferretería${accuracy}. Espera un momento e intenta de nuevo.`,
    };
  }
  return {
    code: "sin_ubicacion",
    message: "Falta la ubicación de este equipo. Permite la ubicación en el navegador para marcar.",
  };
}

/**
 * Revisa la cerca para una petición del kiosco. Devuelve el motivo de bloqueo o
 * null si puede continuar. Guarda la lectura en las marcaciones y en los reportes
 * periódicos de ubicación.
 */
export async function checkGeofence(
  req: Request,
  input: { route: string; ip: string; userAgent: string; branchId: string | null; enforce: boolean },
): Promise<GeoBlock | null> {
  const config = await loadConfig();
  if (!config || config.mode === "apagado") return null;

  const header = parseGeoHeader(req.headers.get(GEO_HEADER));
  const reading: GeoReading = header ?? { status: "buscando" };
  const result = evaluateGeofence(header, config.points, config);
  const inside = result.verdict === "dentro" || result.verdict === "sin_configurar";
  const block = input.enforce && config.mode === "bloquear" && !inside;

  // header === null: una pantalla abierta antes de esta versión; no dice nada útil.
  if (header && (input.route === "mark" || input.route === "location")) {
    await record({ ...input, reading, result, mode: config.mode, allowed: !block });
  }
  return block ? blockFor(result, reading, config.radiusM) : null;
}
