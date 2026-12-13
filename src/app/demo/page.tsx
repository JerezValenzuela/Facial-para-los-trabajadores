import type { Metadata } from "next";
import { AttendanceView } from "@/app/dashboard/attendance-view";
import { parseReportFilters } from "@/lib/attendance/filters";
import { readDemoOverrides } from "@/lib/demo/calendar-cookie";
import { buildDemoReport } from "@/lib/demo/data";
import { todayInTz } from "@/lib/time";

export const metadata: Metadata = { title: "Asistencia" };

export default async function DemoAttendancePage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await props.searchParams;
  const filters = parseReportFilters(sp);
  const view = sp.vista === "resumen" ? "resumen" : "lista";
  const report = buildDemoReport(filters, await readDemoOverrides());
  return (
    <AttendanceView
      report={report}
      filters={filters}
      view={view}
      basePath="/demo"
      exportPath="/demo/excel"
      readOnly
      today={todayInTz()}
    />
  );
}
