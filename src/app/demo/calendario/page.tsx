import type { Metadata } from "next";
import { CalendarView } from "@/app/dashboard/calendario/calendar-view";
import { SchedulesSummary } from "@/app/dashboard/calendario/schedules-summary";
import { PageHeader } from "@/components/ui";
import { readDemoOverrides } from "@/lib/demo/calendar-cookie";
import { DEMO_BRANCHES, DEMO_EMPLOYEES, demoConfig } from "@/lib/demo/data";
import { todayInTz } from "@/lib/time";
import { resetDemoAction, saveDemoCalendarEntryAction, toggleDemoCalendarEntryAction } from "./actions";

export const metadata: Metadata = { title: "Calendario laboral" };

export default async function DemoCalendarPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await props.searchParams;
  const today = todayInTz();
  const raw = typeof sp.mes === "string" ? sp.mes : "";
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? raw : today.slice(0, 7);
  const overrides = await readDemoOverrides();
  const config = demoConfig(overrides);
  const employees = DEMO_EMPLOYEES.map((e) => ({ id: e.id, full_name: e.full_name, branch_id: e.branch_id }));
  return (
    <>
      <PageHeader
        title="Calendario laboral"
        description="Demostración: los cambios se guardan solo en este navegador (cookie) y sirven para probar el panel y el Excel con datos simulados."
        actions={
          <form action={resetDemoAction}>
            <button className="btn-secondary min-h-[44px]">Restablecer demostración{overrides.length ? ` (${overrides.length})` : ""}</button>
          </form>
        }
      />
      <CalendarView
        month={month}
        basePath="/demo/calendario"
        today={today}
        entries={config.calendar}
        branches={DEMO_BRANCHES}
        employees={employees}
        config={config}
        saveAction={saveDemoCalendarEntryAction}
        toggleAction={toggleDemoCalendarEntryAction}
      />
      <SchedulesSummary config={config} branches={DEMO_BRANCHES} employees={employees} />
    </>
  );
}
