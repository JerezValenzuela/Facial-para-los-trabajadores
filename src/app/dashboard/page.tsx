import type { Metadata } from "next";
import { requireAdminSession } from "@/lib/auth";
import { parseReportFilters } from "@/lib/attendance/filters";
import { loadReport } from "@/lib/attendance/report-data";
import { AttendanceView } from "./attendance-view";

export const metadata: Metadata = { title: "Asistencia" };

export default async function AttendancePage(props: PageProps<"/dashboard">) {
  const sp = await props.searchParams;
  const filters = parseReportFilters(sp);
  const view = sp.vista === "resumen" ? "resumen" : "lista";
  const { supabase } = await requireAdminSession();
  const report = await loadReport(supabase, filters);
  return <AttendanceView report={report} filters={filters} view={view} />;
}
