import type { Metadata } from "next";
import { requireAdminSession } from "@/lib/auth";
import { loadJornadaConfig } from "@/lib/attendance/jornada-data";
import { todayInTz } from "@/lib/time";
import { Notice, PageHeader } from "@/components/ui";
import { CalendarView } from "./calendar-view";
import { saveCalendarEntryAction, setCalendarEntryActiveAction } from "./actions";
import { SchedulesSummary } from "./schedules-summary";

export const metadata: Metadata = { title: "Calendario laboral" };

function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

export default async function CalendarPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await props.searchParams;
  const today = todayInTz();
  const raw = typeof sp.mes === "string" ? sp.mes : "";
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? raw : today.slice(0, 7);
  const { supabase } = await requireAdminSession();
  const [{ config, available }, { data: branches }, { data: employees }] = await Promise.all([
    loadJornadaConfig(supabase, monthRange(month)),
    supabase.from("branches").select("id, name").order("name"),
    supabase.from("employees").select("id, full_name, branch_id").eq("active", true).order("full_name"),
  ]);
  const ordered = (branches ?? []).sort((a, b) => (/pucar/i.test(a.name) ? -1 : /pucar/i.test(b.name) ? 1 : a.name.localeCompare(b.name, "es")));

  return (
    <>
      <PageHeader
        title="Calendario laboral"
        description="Feriados nacionales y locales, jornadas especiales y días cerrados por sucursal. Los cambios valen desde que se guardan y no alteran marcaciones ya registradas."
      />
      {!available && (
        <div className="mb-4">
          <Notice tone="warning" title="El calendario laboral todavía no está activado">
            Falta aplicar la migración en la base de datos. Mientras tanto, la asistencia se calcula exactamente como antes y
            aquí no se puede guardar nada.
          </Notice>
        </div>
      )}
      <CalendarView
        month={month}
        basePath="/dashboard/calendario"
        today={today}
        entries={config.calendar}
        branches={ordered}
        employees={employees ?? []}
        config={config}
        saveAction={saveCalendarEntryAction}
        toggleAction={setCalendarEntryActiveAction}
        readOnlyReason={available ? null : "Disponible cuando se active el calendario laboral en la base de datos."}
      />
      <SchedulesSummary config={config} branches={ordered} employees={employees ?? []} />
    </>
  );
}
