import Link from "next/link";
import type { EmployeeTotals, TotalsRow } from "@/lib/attendance/calc";
import { formatMinutes, formatSignedMinutes } from "@/lib/time";

/**
 * Vista "Resumen por empleado": una fila por empleado con el total del período.
 * Horas trabajadas = horas REALES (lo que se paga). Los minutos perdidos ya están
 * fuera de esas horas: se muestran como información, no se restan otra vez.
 */
export function EmployeeSummaryTable({
  summary,
  branchNames,
  detailHref,
  defaultExitTime,
  halfDayExitTime = "13:00",
  showLegend = true,
}: {
  /** La explicación se muestra una sola vez (debajo de la última sucursal). */
  showLegend?: boolean;
  summary: { employees: EmployeeTotals[]; total: TotalsRow };
  branchNames: Record<string, string>;
  detailHref: (employeeId: string) => string;
  defaultExitTime: string;
  /** Salida asumida en media jornada (sábado). */
  halfDayExitTime?: string;
}) {
  return (
    <>
      {/* Móvil: tarjeta por empleado con las horas y las suplementarias; el resto en «Ver detalle». */}
      <ul className="jc-cards md:hidden" aria-label="Resumen por empleado">
        {summary.employees.map((e) => (
          <SummaryCard
            key={e.employeeId}
            t={e}
            title={e.employeeName}
            subtitle={branchNames[e.branchId] ?? "—"}
            href={detailHref(e.employeeId)}
          />
        ))}
        <SummaryCard
          t={summary.total}
          title={`Total · ${summary.employees.length} ${summary.employees.length === 1 ? "empleado" : "empleados"}`}
          subtitle="Todo el período"
          total
        />
      </ul>
      <div className="card hidden overflow-x-auto md:block">
        <table className="jc-att min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="th">Empleado</th>
              <th className="th">Sucursal</th>
              <th className="th text-center">Días trabajados</th>
              <th className="th text-center">Faltas</th>
              <th className="th text-center">Permisos</th>
              <th className="th text-center" title="Días con entrada que no marcó completos (amarillo)">
                No marcó bien
              </th>
              <th className="th text-center" title="Días con entrada cuyas horas no se pueden calcular">
                Sin horas
              </th>
              <th className="th text-right">Horas marcadas</th>
              <th className="th text-right" title="Horas de los días que no marcó bien">Horas asumidas</th>
              <th className="th text-right">Total horas</th>
              <th className="th text-right" title="Lunes a viernes: tiempo contable − 8 h por día (suma neta). Negativo = debe tiempo.">
                Suplementarias
              </th>
              <th className="th text-right" title="Horas trabajadas en sábados (acumulador propio)">Sábados</th>
              <th className="th text-right" title="Horas trabajadas en domingos (acumulador propio)">Domingos</th>
              <th className="th text-right" title="Horas trabajadas en feriados (acumulador propio)">Feriados</th>
              <th className="th text-right">Atraso entrada</th>
              <th className="th text-right">Exceso almuerzo</th>
              <th className="th text-right">Minutos perdidos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {summary.employees.map((e) => (
              <tr key={e.employeeId} className="hover:bg-slate-50">
                <td className="td jc-name font-medium">
                  <Link href={detailHref(e.employeeId)} className="hover:text-brand-700 hover:underline" title="Ver sus días">
                    {e.employeeName}
                  </Link>
                </td>
                <td className="td">{branchNames[e.branchId] ?? "—"}</td>
                <Cells t={e} />
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-brand-500 bg-brand-50">
            <tr>
              <td className="td font-bold" colSpan={2}>
                TOTAL ({summary.employees.length} {summary.employees.length === 1 ? "empleado" : "empleados"})
              </td>
              <Cells t={summary.total} bold />
            </tr>
          </tfoot>
        </table>
      </div>
      {showLegend && <ul className="jc-in-top mt-3 max-w-[1400px] space-y-1.5 rounded-[18px] border border-slate-200 bg-[#0e1c14]/40 px-[18px] py-3.5 text-xs text-pretty text-slate-600 backdrop-blur-xl [&_b]:font-semibold [&_b]:text-[#e9efe9]">
        <li>
          <b>Horas marcadas</b> = días bien marcados (de la entrada a la salida, menos el almuerzo que tomó).{" "}
          <b>Horas asumidas</b> = días que no marcó bien: se cuenta hasta las {defaultExitTime} con 1 h de almuerzo (sábado / media jornada: hasta las {halfDayExitTime}, sin almuerzo).{" "}
          <b>Total horas</b> = las dos juntas. Si decides no pagar los días mal marcados, paga solo las <b>horas marcadas</b>.
        </li>
        <li>
          <b>Suplementarias</b> (lunes a viernes) = tiempo contable de cada día − 8 h. Nada suma (ni llegar antes, ni volver
          antes del almuerzo, ni quedarse después de las {defaultExitTime}): el atraso y el exceso de almuerzo (pasada la
          tolerancia), irse antes y los permisos restan. Es la suma neta del
          período: <span className="text-emerald-700">positivo</span> = horas a favor, <span className="text-red-600">negativo</span> = debe tiempo.
        </li>
        <li>
          <b>Sábados, Domingos y Feriados</b> = horas trabajadas esos días, cada una en su propio acumulador. No se suman a
          las suplementarias de lunes a viernes ni se cuentan dos veces (un feriado en sábado va solo a Feriados).
        </li>
        <li>
          <b>Minutos perdidos</b> = atraso de entrada + exceso de almuerzo. Ya están fuera de las horas reales: son
          informativos, no se restan otra vez.
        </li>
        <li>
          <b>Días anulados o feriados</b> (tachados en la lista completa): no cuentan para nada, ni en horas, ni en
          suplementarias, ni como falta.
        </li>
        <li>
          <b>No marcó bien</b>: días con entrada que no marcó completos (amarillo). Si salió al almuerzo y no volvió a marcar,
          solo se cuentan sus horas hasta el almuerzo. <b>Sin horas</b>: no se
          pudieron calcular (por ejemplo, entró después de la hora de salida asumida y no marcó “Salir”); revisa esos días (toca el nombre).
        </li>
      </ul>}
    </>
  );
}

function Cells({ t, bold }: { t: TotalsRow; bold?: boolean }) {
  const strong = bold ? "font-bold" : "";
  return (
    <>
      <td className={`td text-center ${strong}`}>{t.daysWorked}</td>
      <td className={`td text-center ${strong} ${t.absences ? "text-amber-700" : "text-slate-400"}`}>{t.absences}</td>
      <td className={`td text-center ${strong} ${t.permissionDays ? "" : "text-slate-400"}`}>{t.permissionDays}</td>
      <td className={`td text-center ${strong} ${t.daysBadlyMarked ? "font-semibold text-amber-700" : "text-slate-400"}`}>{t.daysBadlyMarked}</td>
      <td className={`td text-center ${strong} ${t.daysWithoutHours ? "font-semibold text-amber-700" : "text-slate-400"}`}>
        {t.daysWithoutHours}
      </td>
      <td className={`td text-right whitespace-nowrap ${strong}`}>{formatMinutes(t.markedMinutes)}</td>
      <td className={`td text-right whitespace-nowrap ${strong} ${t.assumedMinutes ? "text-amber-700" : "text-slate-400"}`}>
        {formatMinutes(t.assumedMinutes)}
      </td>
      <td className="td text-right text-base font-bold whitespace-nowrap text-slate-900">{formatMinutes(t.workedMinutes)}</td>
      <td
        className={`td text-right text-base font-bold whitespace-nowrap ${
          t.supplementaryMinutes > 0 ? "text-emerald-700" : t.supplementaryMinutes < 0 ? "text-red-600" : "text-slate-400"
        }`}
      >
        {formatSignedMinutes(t.supplementaryMinutes)}
      </td>
      {[t.saturdayMinutes, t.sundayMinutes, t.holidayMinutes].map((m, i) => (
        <td key={i} className={`td text-right whitespace-nowrap ${strong} ${m ? "" : "text-slate-400"}`}>
          {formatMinutes(m ?? 0)}
        </td>
      ))}
      <td className={`td text-right whitespace-nowrap ${strong} ${t.lateMinutes ? "text-red-600" : "text-slate-400"}`}>
        {t.lateMinutes} min
      </td>
      <td className={`td text-right whitespace-nowrap ${strong} ${t.lunchExcessMinutes ? "text-red-600" : "text-slate-400"}`}>
        {t.lunchExcessMinutes} min
      </td>
      <td className="td text-right whitespace-nowrap">
        {t.lostMinutes ? (
          <span className="rounded-full border border-red-300 bg-red-100 px-2.5 py-0.5 text-[12.5px] font-semibold text-red-800">{formatMinutes(t.lostMinutes)}</span>
        ) : (
          <span className="text-slate-400">0</span>
        )}
      </td>
    </>
  );
}

function SummaryCard({ t, title, subtitle, href, total }: { t: TotalsRow; title: string; subtitle: string; href?: string; total?: boolean }) {
  const supl = t.supplementaryMinutes > 0 ? "text-emerald-700" : t.supplementaryMinutes < 0 ? "text-red-600" : "text-slate-500";
  const issues = t.daysBadlyMarked + t.daysWithoutHours;
  const state = t.lostMinutes
    ? { tone: "red", label: "Atraso o exceso" }
    : issues
      ? { tone: "yellow", label: "Incompleto" }
      : { tone: "green", label: "Correcto" };
  const rows: [string, string, string?][] = [
    ["Días trabajados", String(t.daysWorked)],
    ["Faltas", String(t.absences), t.absences ? "text-amber-700" : undefined],
    ["Permisos", String(t.permissionDays)],
    ["No marcó bien", String(t.daysBadlyMarked), t.daysBadlyMarked ? "text-amber-700" : undefined],
    ["Sin horas", String(t.daysWithoutHours), t.daysWithoutHours ? "text-amber-700" : undefined],
    ["Horas marcadas", formatMinutes(t.markedMinutes)],
    ["Horas asumidas", formatMinutes(t.assumedMinutes), t.assumedMinutes ? "text-amber-700" : undefined],
    ["Sábados", formatMinutes(t.saturdayMinutes ?? 0)],
    ["Domingos", formatMinutes(t.sundayMinutes ?? 0)],
    ["Feriados", formatMinutes(t.holidayMinutes ?? 0)],
    ["Atraso entrada", `${t.lateMinutes} min`, t.lateMinutes ? "text-red-600" : undefined],
    ["Exceso almuerzo", `${t.lunchExcessMinutes} min`, t.lunchExcessMinutes ? "text-red-600" : undefined],
    ["Minutos perdidos", formatMinutes(t.lostMinutes), t.lostMinutes ? "text-red-600" : undefined],
  ];
  return (
    <li className={`jc-card jc-card-${total ? "gray" : state.tone} ${total ? "jc-card-sum" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[15px] leading-5 font-semibold text-slate-900">{title}</p>
          <p className="truncate text-xs text-slate-500">{subtitle}</p>
        </div>
        {!total && <span className={`jc-state jc-state-${state.tone}`}>{state.label}</span>}
      </div>
      <dl className="jc-marks jc-marks-3">
        <div>
          <dt>Total horas</dt>
          <dd className="font-semibold">{formatMinutes(t.workedMinutes)}</dd>
        </div>
        <div>
          <dt>Suplementarias</dt>
          <dd className={`font-semibold ${supl}`}>{formatSignedMinutes(t.supplementaryMinutes)}</dd>
        </div>
        <div>
          <dt>Días</dt>
          <dd>{t.daysWorked}</dd>
        </div>
      </dl>
      <details className="jc-card-more">
        <summary>
          <span className="jc-card-more-label">Ver detalle</span>
          {href && (
            <Link href={href} className="jc-link-btn" onClick={(e) => e.stopPropagation()}>
              Ver sus días →
            </Link>
          )}
        </summary>
        <dl className="jc-card-details">
          {rows.map(([k, v, tone]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className={tone}>{v}</dd>
            </div>
          ))}
        </dl>
      </details>
    </li>
  );
}
