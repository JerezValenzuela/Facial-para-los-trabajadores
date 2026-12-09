import type { ReactNode } from "react";
import type { Metadata } from "next";
import { requireAdminSession } from "@/lib/auth";
import {
  filtersToQuery,
  lastMonthRange,
  MAX_RANGE_DAYS,
  parseReportFilters,
  thisMonthRange,
} from "@/lib/attendance/filters";
import { summarizeByEmployee } from "@/lib/attendance/calc";
import { loadReport } from "@/lib/attendance/report-data";
import Link from "next/link";
import { addDays, formatDateLabel, formatMinutes, formatSignedMinutes, todayInTz } from "@/lib/time";
import { describeTolerance } from "@/lib/attendance/tolerance";
import { EmptyState, PageHeader } from "@/components/ui";
import { IconDownload } from "@/components/icons";
import { AttendanceTable } from "./attendance-table";
import { EmployeeSummaryTable } from "./employee-summary";
import { FiltersForm } from "./filters-form";

export const metadata: Metadata = { title: "Asistencia" };

export default async function AttendancePage(props: PageProps<"/dashboard">) {
  const sp = await props.searchParams;
  const filters = parseReportFilters(sp);
  const view = sp.vista === "resumen" ? "resumen" : "lista";
  const { supabase } = await requireAdminSession();
  const report = await loadReport(supabase, filters);
  const query = filtersToQuery(filters);
  const viewQuery = view === "resumen" ? "&vista=resumen" : "";
  const today = todayInTz();
  const range =
    filters.from === filters.to
      ? `${filters.from === today ? "Hoy, " : ""}${formatDateLabel(filters.from)}`
      : `Del ${formatDateLabel(filters.from)} al ${formatDateLabel(filters.to)}`;
  // Accesos rápidos que conservan la sucursal, el empleado, "solo novedades" y la vista.
  const quick = (r: { from: string; to: string }) => `/dashboard?${filtersToQuery({ ...filters, ...r })}${viewQuery}`;
  const viewHref = (v: "lista" | "resumen") => `/dashboard?${query}${v === "resumen" ? "&vista=resumen" : ""}`;
  const summary = summarizeByEmployee(report.rows);
  // Una tabla por sucursal: primero Pucará, debajo Rumicucho (y las demás por nombre).
  const branchOrder = (name: string) => (/pucar/i.test(name) ? 0 : /rumicucho/i.test(name) ? 1 : 2);
  const groups = [...new Set(report.rows.map((r) => r.branchId))]
    .map((id) => ({ id, name: report.branchName.get(id) ?? "Sin sucursal", rows: report.rows.filter((r) => r.branchId === id) }))
    .sort((a, b) => branchOrder(a.name) - branchOrder(b.name) || a.name.localeCompare(b.name, "es"));
  const tolFallback = { entry: report.settings.entry_tolerance_minutes, lunch: report.settings.lunch_tolerance_minutes };
  const quickLinks: { label: string; range: { from: string; to: string } }[] = [
    { label: "Hoy", range: { from: today, to: today } },
    { label: "Ayer", range: { from: addDays(today, -1), to: addDays(today, -1) } },
    { label: "Últimos 7 días", range: { from: addDays(today, -6), to: today } },
    { label: "Últimos 30 días", range: { from: addDays(today, -29), to: today } },
    { label: "Este mes", range: thisMonthRange(today) },
    { label: "Mes pasado", range: lastMonthRange(today) },
  ];

  return (
    <>
      <PageHeader
        title="Asistencia"
        description={`${range} · Tolerancia de entrada: ${describeTolerance(report.tolerancePeriods, filters.from, filters.to, tolFallback, "entry")} · Almuerzo ${report.settings.lunch_allowed_minutes} min (tolerancia: ${describeTolerance(report.tolerancePeriods, filters.from, filters.to, tolFallback, "lunch")})`}
        actions={
          <a href={`/api/admin/export?${query}${viewQuery}`} className="btn-primary max-md:w-full">
            <IconDownload className="h-4 w-4" /> Descargar Excel
          </a>
        }
      />

      <FiltersForm
        view={view}
        from={filters.from}
        to={filters.to}
        branchId={filters.branchId ?? ""}
        employeeId={filters.employeeId ?? ""}
        onlyIssues={filters.onlyIssues}
        branches={report.branches}
        employees={report.employees}
      >
        <p className="jc-quick flex flex-wrap items-center gap-1.5 text-[11.5px] text-slate-500 sm:col-span-2 lg:col-span-5">
          <span className="mr-1 max-md:sr-only">Ver rápido:</span>
          {quickLinks.map((q) => (
            <Link key={q.label} href={quick(q.range)} className="jc-chip">
              {q.label}
            </Link>
          ))}
          <span className="ml-1 text-slate-400 max-md:hidden">· Rango máximo: {MAX_RANGE_DAYS} días.</span>
        </p>
      </FiltersForm>

      <div className="jc-stagger jc-kpis mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Registros" value={report.totals.rows} />
        <Stat label="Horas trabajadas" value={formatMinutes(summary.total.workedMinutes)} main />
        <Stat label="Con atraso" value={report.totals.late} tone="red" />
        <Stat label="Exceso de almuerzo" value={report.totals.lunchExcess} tone="red" />
        <Stat label="Incompletos" value={report.totals.incomplete} tone="yellow" />
        <Stat label="Suplementarias" value={formatSignedMinutes(summary.total.supplementaryMinutes)} signed={summary.total.supplementaryMinutes} />
      </div>

      <div className="jc-segment mb-3" role="tablist" aria-label="Vista">
        {(
          [
            ["lista", "📋 Lista completa"],
            ["resumen", "👤 Resumen por empleado"],
          ] as const
        ).map(([v, label]) => (
          <Link
            key={v}
            href={viewHref(v)}
            role="tab"
            aria-selected={view === v}
            className="jc-tab"
          >
            {label}
          </Link>
        ))}
      </div>

      {report.rows.length === 0 ? (
        <EmptyState title="Sin registros para estos filtros">
          Prueba con otro rango de fechas o revisa que haya empleados activos.
        </EmptyState>
      ) : view === "resumen" ? (
        groups.map((g) => (
          <BranchSection key={g.id} name={g.name} count={g.rows.length} multiple={groups.length > 1}>
            <EmployeeSummaryTable
              summary={summarizeByEmployee(g.rows)}
          branchNames={Object.fromEntries(report.branchName)}
          detailHref={(employeeId) => `/dashboard?${filtersToQuery({ ...filters, employeeId })}`}
          defaultExitTime={report.settings.default_exit_time.slice(0, 5)}
          halfDayExitTime={report.settings.half_day_exit_time.slice(0, 5)}
              showLegend={g === groups[groups.length - 1]}
            />
          </BranchSection>
        ))
      ) : (
        groups.map((g) => (
          <BranchSection key={g.id} name={g.name} count={g.rows.length} multiple={groups.length > 1}>
            <AttendanceTable
              rows={g.rows}
              branchNames={Object.fromEntries(report.branchName)}
              lunchAllowedMinutes={report.settings.lunch_allowed_minutes}
            />
          </BranchSection>
        ))
      )}
      <p className="jc-in-top mt-3 max-w-[1400px] rounded-[18px] border border-slate-200 bg-[#0e1c14]/40 px-[18px] py-3.5 text-xs text-pretty text-slate-600 backdrop-blur-xl">
        Filas en <span className="font-semibold text-red-700">rojo</span>: atraso o exceso de almuerzo. En{" "}
        <span className="font-semibold text-amber-700">amarillo</span>: marcaciones incompletas. En{" "}
        <span className="font-semibold text-sky-700">celeste</span>: permiso todo el día.{" "}
        <span className="text-slate-400 line-through">Tachado</span>: día anulado o feriado, no cuenta para nada (se anula o se
        quita con el botón ⋯ de la fila). “Libre” en Horario: marcó en un día
        que no le toca trabajar (no cuenta atraso). Valores con <i>*</i> en gris: no marcó bien; se cuenta hasta las{" "}
        {report.settings.default_exit_time.slice(0, 5)} con {report.settings.lunch_allowed_minutes} min de almuerzo (sábado: hasta las{" "}
        {report.settings.half_day_exit_time.slice(0, 5)}) (horas
        asumidas). Toca una fila para ver sus fotos. Horas en hora de Ecuador.
      </p>
    </>
  );
}

function Stat({
  label,
  value,
  tone,
  signed,
  main,
}: {
  label: string;
  /** Indicador principal: en el teléfono ocupa todo el ancho. */
  main?: boolean;
  value: number | string;
  tone?: "red" | "yellow";
  /** Para valores con signo (suplementarias): verde si es a favor, rojo si debe. */
  signed?: number;
}) {
  const n = typeof value === "number" ? value : 0;
  const color =
    signed !== undefined
      ? signed > 0
        ? "text-emerald-700"
        : signed < 0
          ? "text-red-600"
          : "text-slate-900"
      : tone === "red" && n > 0
        ? "text-red-600"
        : tone === "yellow" && n > 0
          ? "text-amber-600"
          : "text-slate-900";
  return (
    <div className={`jc-kpi ${color} ${main ? "jc-kpi-main" : ""}`}>
      <p className="text-[11px] font-medium tracking-[0.08em] text-slate-500 uppercase">{label}</p>
      <p className="jc-kpi-value text-[28px] leading-tight font-semibold tracking-tight">{value}</p>
    </div>
  );
}

function BranchSection({ name, count, multiple, children }: { name: string; count: number; multiple: boolean; children: ReactNode }) {
  if (!multiple) return <>{children}</>;
  return (
    <section className="mb-6" aria-label={`Sucursal ${name}`}>
      <h2 className="mb-2 flex items-baseline gap-2 px-1 text-lg font-semibold text-slate-900">
        {name}
        <span className="text-xs font-normal text-slate-500">
          {count} {count === 1 ? "registro" : "registros"}
        </span>
      </h2>
      {children}
    </section>
  );
}
