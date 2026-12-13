import type { JornadaConfig } from "@/lib/attendance/jornada";
import { MODE_LABEL } from "@/lib/attendance/jornada";

const DOW = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const hm = (t: string | null) => (t ? t.slice(0, 5) : "—");

/** Horarios generales por sucursal y jornadas individuales vigentes (solo lectura). */
export function SchedulesSummary({
  config,
  branches,
  employees,
}: {
  config: JornadaConfig;
  branches: { id: string; name: string }[];
  employees: { id: string; full_name: string }[];
}) {
  const latest = (branchId: string, dow: number) =>
    config.branchSchedules
      .filter((s) => s.branchId === branchId && s.isoDow === dow)
      .sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];
  const people = [...new Set(config.employeeDays.filter((d) => d.active).map((d) => d.employeeId))];
  const name = (id: string) => employees.find((e) => e.id === id)?.full_name ?? "Trabajador";
  const bname = (id: string | null) => (id ? branches.find((b) => b.id === id)?.name ?? "—" : "—");
  if (!config.branchSchedules.length && !people.length) return null;

  return (
    <section className="mt-6 grid gap-4 lg:grid-cols-2" aria-label="Horarios vigentes">
      {config.branchSchedules.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <h2 className="border-b border-slate-200 px-4 py-3 font-semibold text-slate-900">Horario general por sucursal</h2>
          <table className="min-w-full divide-y divide-slate-100 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="th">Día</th>
                {branches.map((b) => (
                  <th key={b.id} className="th">{b.name}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {DOW.map((d, i) => (
                <tr key={d}>
                  <td className="td font-medium">{d}</td>
                  {branches.map((b) => {
                    const s = latest(b.id, i + 1);
                    return (
                      <td key={b.id} className="td text-[13px]">
                        {!s ? "—" : !s.isOpen ? "Cerrado" : `${hm(s.entryTime)}–${hm(s.exitTime)} · ${s.lunchEnabled ? "almuerzo" : "sin almuerzo"} · ${MODE_LABEL[s.mode]}`}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {people.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <h2 className="border-b border-slate-200 px-4 py-3 font-semibold text-slate-900">Jornadas individuales</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {people.map((id) => (
              <li key={id} className="px-4 py-3">
                <p className="font-semibold text-slate-900">{name(id)}</p>
                <ul className="mt-1 grid gap-0.5 text-[13px] text-slate-700">
                  {config.employeeDays
                    .filter((d) => d.employeeId === id && d.active)
                    .sort((a, b) => a.isoDow - b.isoDow)
                    .map((d) => (
                      <li key={`${d.isoDow}-${d.validFrom}`}>
                        {DOW[d.isoDow - 1]}:{" "}
                        {d.works
                          ? `${bname(d.branchId)} ${hm(d.entryTime)}–${hm(d.exitTime)}${d.mandatory ? " · obligatorio" : ""}`
                          : "no trabaja"}
                      </li>
                    ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
