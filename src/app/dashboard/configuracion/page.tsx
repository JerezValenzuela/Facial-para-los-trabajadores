import type { Metadata } from "next";
import { requireAdminSession } from "@/lib/auth";
import { DEFAULT_SETTINGS, withTolerancesFor } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { formatDateTime, todayInTz } from "@/lib/time";
import { PageHeader } from "@/components/ui";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Configuración" };

export default async function SettingsPage() {
  const { supabase } = await requireAdminSession();
  const [{ data }, { data: periods }] = await Promise.all([
    supabase.from("settings").select("*").eq("id", 1).maybeSingle(),
    supabase.from("tolerance_periods").select("starts_on, entry_tolerance_minutes, lunch_tolerance_minutes"),
  ]);
  // Las tolerancias que se muestran son las que rigen hoy.
  const s = withTolerancesFor(data ?? DEFAULT_SETTINGS, periods, todayInTz());
  // La cerca solo se lee con la llave de servidor (la sesión ya se verificó arriba).
  const { data: geofence } = await supabaseAdmin()
    .from("kiosk_geofence")
    .select("mode, radius_m")
    .eq("id", 1)
    .maybeSingle();
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Configuración"
        description={`Reglas de negocio, reconocimiento y alertas. Última modificación: ${formatDateTime(s.updated_at)}`}
      />
      <SettingsForm
        values={s}
        geofence={geofence ? { block: geofence.mode === "bloquear", radiusM: geofence.radius_m } : null}
      />
    </div>
  );
}
