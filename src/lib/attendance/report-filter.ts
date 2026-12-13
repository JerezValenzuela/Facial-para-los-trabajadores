/**
 * Filtros y totales del reporte (puros): los usan el dashboard, el Excel y el modo demo,
 * así los tres muestran EXACTAMENTE los mismos números.
 */
import type { ReportRow } from "./calc";
import type { ReportFilters } from "./filters";

export function applyReportFilters(rows: ReportRow[], f: Partial<ReportFilters>): ReportRow[] {
  let out = rows;
  // Sucursal donde corresponde la jornada (o donde marcó): un domingo cubierto en
  // Pucará por alguien de Rumicucho aparece en Pucará.
  if (f.branchId) out = out.filter((r) => r.effectiveBranchId === f.branchId);
  if (f.employeeId) out = out.filter((r) => r.employeeId === f.employeeId);
  switch (f.dayType) {
    case "ordinaria":
    case "sabado":
    case "domingo":
      out = out.filter((r) => r.weekdayCategory === f.dayType);
      break;
    case "feriado":
    case "especial":
      out = out.filter((r) => r.dayCategory === f.dayType);
      break;
  }
  switch (f.state) {
    case "incompletas":
      out = out.filter((r) => !r.annulment && r.entrada && r.status === "incompleto");
      break;
    case "atrasos":
      out = out.filter((r) => !r.annulment && r.lateMinutes > 0);
      break;
    case "ausencias":
      out = out.filter((r) => r.absent);
      break;
  }
  if (f.onlyIssues) {
    out = out.filter(
      (r) => r.annulment || r.flagged || r.status === "incompleto" || r.status === "sin_marcaciones" || r.permission || r.observation || r.earlyExitMinutes > 0,
    );
  }
  return out;
}

export type ReportTotals = { rows: number; late: number; lunchExcess: number; incomplete: number; permissions: number; absences: number; earlyExits: number };

export function reportTotals(rows: ReportRow[]): ReportTotals {
  // Los días anulados (o feriados) se ven en la tabla, pero no cuentan en los indicadores.
  const counted = rows.filter((r) => !r.annulment);
  return {
    rows: rows.length,
    late: counted.filter((r) => r.lateMinutes > 0).length,
    lunchExcess: counted.filter((r) => r.lunchExcessMinutes > 0).length,
    incomplete: counted.filter((r) => r.status === "incompleto" || r.status === "sin_marcaciones").length,
    permissions: counted.filter((r) => r.permission).length,
    absences: counted.filter((r) => r.absent).length,
    earlyExits: counted.filter((r) => r.earlyExitMinutes > 0).length,
  };
}
