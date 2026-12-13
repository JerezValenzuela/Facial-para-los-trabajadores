import { NextResponse } from "next/server";
import { MAX_EXPORT_DAYS, parseReportFilters } from "@/lib/attendance/filters";
import { attachmentDisposition, buildAttendanceWorkbook, excelFileName } from "@/lib/attendance/excel";
import { readDemoOverrides } from "@/lib/demo/calendar-cookie";
import { buildDemoReport } from "@/lib/demo/data";
import { isDemoEnabled } from "@/lib/demo/enabled";

/** Excel de la DEMOSTRACIÓN (datos simulados). En producción responde 404. */
export async function GET(req: Request) {
  if (!isDemoEnabled()) return new NextResponse("No encontrado", { status: 404 });
  const params = new URL(req.url).searchParams;
  const filters = parseReportFilters(params, new Date(), { maxDays: MAX_EXPORT_DAYS });
  const report = buildDemoReport(filters, await readDemoOverrides());
  const xlsx = await buildAttendanceWorkbook(report, filters, new Map(), { openSummary: params.get("vista") === "resumen", demo: true });
  const name = excelFileName(report, filters).replace(/^JerezCons_/, "JerezCons_DEMO_");
  return new NextResponse(new Uint8Array(xlsx), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": attachmentDisposition(name),
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
