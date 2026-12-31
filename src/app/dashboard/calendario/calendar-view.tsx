"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { ActionResult } from "@/lib/action-result";
import type { CalendarEntryInput } from "@/lib/attendance/calendar-schema";
import {
  ATTENDANCE_MODES,
  DAY_KIND_LABEL,
  DAY_KINDS,
  MODE_LABEL,
  resolveBranchDay,
  type CalendarEntry,
  type DayKind,
  type JornadaConfig,
} from "@/lib/attendance/jornada";
import { FieldError } from "@/components/ui";

type Branch = { id: string; name: string };
type Employee = { id: string; full_name: string; branch_id: string };

export type CalendarViewProps = {
  /** YYYY-MM */
  month: string;
  basePath: string;
  today: string;
  entries: CalendarEntry[];
  branches: Branch[];
  employees: Employee[];
  /** Horarios generales e individuales (para mostrar cómo queda cada día). */
  config: JornadaConfig;
  saveAction: (input: CalendarEntryInput) => Promise<ActionResult<{ id: string }>>;
  toggleAction: (id: string, active: boolean) => Promise<ActionResult>;
  readOnlyReason?: string | null;
};

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DOW = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const DOW_LONG = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

/** Colores discretos por tipo (con texto: el color nunca es la única señal). */
const KIND_STYLE: Record<DayKind, { chip: string; dot: string }> = {
  normal: { chip: "border-sky-300 bg-sky-50 text-sky-900", dot: "bg-sky-500" },
  feriado_nacional: { chip: "border-violet-300 bg-violet-50 text-violet-900", dot: "bg-violet-500" },
  feriado_local: { chip: "border-fuchsia-300 bg-fuchsia-50 text-fuchsia-900", dot: "bg-fuchsia-500" },
  especial: { chip: "border-amber-300 bg-amber-50 text-amber-900", dot: "bg-amber-500" },
  cerrado: { chip: "border-slate-300 bg-slate-100 text-slate-700", dot: "bg-slate-500" },
};

function pad(n: number) {
  return String(n).padStart(2, "0");
}
function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
function isoDow(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}
function longDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${DOW_LONG[isoDow(date) - 1]} ${d} de ${MONTHS[m - 1].toLowerCase()} de ${y}`;
}
const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");

/** Calendario laboral: vista mensual + detalle del día + formulario (escritorio y teléfono). */
export function CalendarView(props: CalendarViewProps) {
  const { month, basePath, today, entries, branches } = props;
  const [y, m] = month.split("-").map(Number);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ entry: CalendarEntry | null; date: string } | null>(null);

  const days = useMemo(() => {
    const first = `${month}-01`;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const lead = isoDow(first) - 1;
    const cells: (string | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= last; d++) cells.push(`${month}-${pad(d)}`);
    while (cells.length % 7) cells.push(null);
    return cells;
  }, [month, y, m]);

  const byDate = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    for (const e of entries) map.set(e.date, [...(map.get(e.date) ?? []), e]);
    return map;
  }, [entries]);
  const monthEntries = entries.filter((e) => e.date.startsWith(month)).sort((a, b) => a.date.localeCompare(b.date));
  const branchName = (id: string | null) => (id ? branches.find((b) => b.id === id)?.name ?? "—" : "Ambas sucursales");
  const short = (id: string | null) => (id ? (branchName(id).slice(0, 1) || "?").toUpperCase() : "P+R");
  const readOnly = Boolean(props.readOnlyReason);

  return (
    <>
      <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex items-center gap-1.5 max-sm:w-full">
          <Link href={`${basePath}?mes=${shiftMonth(month, -1)}`} className="btn-secondary h-11 w-11 px-0 text-lg" aria-label="Mes anterior">
            ‹
          </Link>
          <h2 className="min-w-0 flex-1 text-center text-base font-semibold sm:min-w-[150px] sm:flex-none sm:text-lg text-slate-900" aria-live="polite">
            {MONTHS[m - 1]} {y}
          </h2>
          <Link href={`${basePath}?mes=${shiftMonth(month, 1)}`} className="btn-secondary h-11 w-11 px-0 text-lg" aria-label="Mes siguiente">
            ›
          </Link>
          <Link href={`${basePath}?mes=${today.slice(0, 7)}`} className="jc-chip ml-1">
            Hoy
          </Link>
        </div>
        <form method="get" className="flex items-center gap-2">
          <label htmlFor="ir-mes" className="text-[12.5px] text-slate-600">
            Ir a
          </label>
          <input id="ir-mes" name="mes" type="month" defaultValue={month} className="input w-[190px]" onChange={(e) => e.target.form?.requestSubmit()} />
        </form>
        {!readOnly && (
          <button type="button" className="btn-primary max-sm:w-full" onClick={() => setEditing({ entry: null, date: selected ?? (today.startsWith(month) ? today : `${month}-01`) })}>
            + Agregar día
          </button>
        )}
      </div>

      <ul className="mb-3 flex flex-wrap gap-2 px-1 text-[11.5px] text-slate-600" aria-label="Leyenda">
        {DAY_KINDS.map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${KIND_STYLE[k].dot}`} />
            {DAY_KIND_LABEL[k]}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-full border border-dashed border-slate-400" />
          Inactivo (no se aplica)
        </li>
      </ul>

      <div className="card overflow-hidden p-0">
        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
          {DOW.map((d) => (
            <div key={d} className="py-2">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((date, i) => {
            if (!date) return <div key={`e${i}`} className="min-h-[64px] border-r border-b border-slate-100 bg-slate-50/40 md:min-h-[104px]" />;
            const list = byDate.get(date) ?? [];
            const dow = isoDow(date);
            const isToday = date === today;
            return (
              <button
                key={date}
                type="button"
                onClick={() => setSelected(date)}
                aria-label={`${longDate(date)}${list.length ? `: ${list.map((e) => `${e.name} (${DAY_KIND_LABEL[e.kind]}${e.active ? "" : ", inactivo"})`).join(", ")}` : ""}`}
                className={`group flex min-h-[64px] flex-col items-stretch gap-1 border-r border-b border-slate-100 p-1.5 text-left transition hover:bg-brand-50/60 focus-visible:relative focus-visible:z-[1] md:min-h-[104px] md:p-2 ${
                  dow >= 6 ? "bg-slate-50/60" : ""
                } ${selected === date ? "ring-2 ring-brand-500 ring-inset" : ""}`}
              >
                <span
                  className={`grid h-6 w-6 place-items-center rounded-full text-[12.5px] font-semibold ${
                    isToday ? "bg-brand-600 text-white" : dow >= 6 ? "text-slate-500" : "text-slate-800"
                  }`}
                >
                  {Number(date.slice(8))}
                </span>
                {/* Teléfono: puntos de color; escritorio: etiquetas con nombre. */}
                <span className="flex flex-wrap gap-1 md:hidden">
                  {list.map((e) => (
                    <span
                      key={e.id}
                      aria-hidden
                      className={`h-2 w-2 rounded-full ${e.active ? KIND_STYLE[e.kind].dot : "border border-dashed border-slate-400"}`}
                    />
                  ))}
                </span>
                <span className="hidden flex-col gap-1 md:flex">
                  {list.map((e) => (
                    <span
                      key={e.id}
                      className={`truncate rounded-md border px-1.5 py-0.5 text-[11px] leading-4 font-medium ${KIND_STYLE[e.kind].chip} ${
                        e.active ? "" : "border-dashed opacity-60 line-through"
                      }`}
                    >
                      {e.name} · {short(e.branchId)}
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <section className="mt-5" aria-label="Días configurados del mes">
        <h2 className="mb-2 px-1 text-lg font-semibold text-slate-900">Días configurados en {MONTHS[m - 1].toLowerCase()}</h2>
        {monthEntries.length === 0 ? (
          <p className="card p-4 text-sm text-slate-500">
            Este mes no tiene feriados ni jornadas especiales: se aplican los horarios generales de cada sucursal.
          </p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {monthEntries.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => setSelected(e.date)} className={`card flex w-full items-start gap-3 p-3 text-left hover:bg-slate-50 ${e.active ? "" : "opacity-70"}`}>
                  <span aria-hidden className={`mt-1 h-3 w-3 shrink-0 rounded-full ${e.active ? KIND_STYLE[e.kind].dot : "border border-dashed border-slate-400"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-900">{e.name}</span>
                    <span className="block text-xs text-slate-500">
                      {longDate(e.date)} · {branchName(e.branchId)}
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-600">
                      {DAY_KIND_LABEL[e.kind]}
                      {e.kind !== "cerrado" && ` · ${hhmm(e.entryTime)}–${hhmm(e.exitTime)} · ${e.lunchEnabled ? `almuerzo ${e.lunchMinutes} min` : "sin almuerzo"} · ${MODE_LABEL[e.mode]}`}
                      {!e.active && " · INACTIVO"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selected && !editing && (
        <DayDetail
          date={selected}
          list={byDate.get(selected) ?? []}
          {...props}
          branchName={branchName}
          readOnly={readOnly}
          onClose={() => setSelected(null)}
          onAdd={() => setEditing({ entry: null, date: selected })}
          onEdit={(entry) => setEditing({ entry, date: entry.date })}
        />
      )}
      {editing && (
        <EntryForm
          key={editing.entry?.id ?? `new-${editing.date}`}
          entry={editing.entry}
          date={editing.date}
          branches={branches}
          employees={props.employees}
          saveAction={props.saveAction}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function DayDetail({
  date,
  list,
  config,
  branches,
  branchName,
  readOnly,
  readOnlyReason,
  toggleAction,
  onClose,
  onAdd,
  onEdit,
}: CalendarViewProps & {
  date: string;
  list: CalendarEntry[];
  branchName: (id: string | null) => string;
  readOnly: boolean;
  onClose: () => void;
  onAdd: () => void;
  onEdit: (e: CalendarEntry) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Cómo queda el día en cada sucursal (con el calendario aplicado).
  const effective = branches.map((b) => ({ b, d: resolveBranchDay({ ...config, calendar: list }, b.id, date) }));
  const individual = config.employeeDays.filter((d) => d.active && d.isoDow === isoDow(date) && d.works && d.validFrom <= date);

  const toggle = (e: CalendarEntry) =>
    start(async () => {
      setError(null);
      const r = await toggleAction(e.id, !e.active);
      if (!r.ok) setError(r.error);
      else router.refresh();
    });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center jc-overlay overflow-y-auto p-4 sm:p-10" role="dialog" aria-modal="true" aria-label={`Detalle del ${longDate(date)}`} onClick={onClose}>
      <div className="jc-modal w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 first-letter:uppercase">{longDate(date)}</h2>
            <p className="text-sm text-slate-500">Cómo se trabaja ese día</p>
          </div>
          <button type="button" onClick={onClose} className="btn-secondary h-[34px] w-[34px] px-0 text-base" aria-label="Cerrar">
            ✕
          </button>
        </div>
        <div className="space-y-4 px-6 py-5 text-sm text-slate-700">
          <ul className="grid gap-2">
            {effective.map(({ b, d }) => (
              <li key={b.id} className="rounded-xl border border-slate-200 px-3 py-2">
                <p className="font-semibold text-slate-900">{b.name}</p>
                <p className="text-[13px]">
                  {!d.open
                    ? `Cerrado${d.name ? ` · ${d.name}` : ""}`
                    : `${d.entryTime ?? "—"}–${d.exitTime ?? "—"} · ${d.lunchEnabled ? "con almuerzo" : "sin almuerzo"} · ${MODE_LABEL[d.mode]}${d.name ? ` · ${d.name}` : ""}`}
                </p>
              </li>
            ))}
          </ul>
          {individual.length > 0 && (
            <p className="text-[12.5px] text-slate-600">
              Jornadas individuales ese día de la semana: {individual.length} trabajador{individual.length === 1 ? "" : "es"} (se aplican salvo cierre o feriado).
            </p>
          )}

          <div>
            <p className="mb-2 font-semibold text-slate-900">Configuración del calendario</p>
            {list.length === 0 ? (
              <p className="text-slate-500">Sin feriados ni jornadas especiales: horario general.</p>
            ) : (
              <ul className="grid gap-2">
                {list.map((e) => (
                  <li key={e.id} className={`rounded-xl border px-3 py-2 ${KIND_STYLE[e.kind].chip} ${e.active ? "" : "border-dashed opacity-70"}`}>
                    <p className="font-semibold">
                      {e.name} {!e.active && <span className="text-xs font-normal">(inactivo)</span>}
                    </p>
                    <p className="text-[12.5px]">
                      {DAY_KIND_LABEL[e.kind]} · {branchName(e.branchId)}
                      {e.kind !== "cerrado" &&
                        ` · ${hhmm(e.entryTime)}–${hhmm(e.exitTime)} · ${e.lunchEnabled ? `almuerzo ${e.lunchMinutes} min` : "sin almuerzo"} · tolerancia ${e.toleranceMinutes ?? "general"}${e.toleranceMinutes !== null ? " min" : ""} · ${MODE_LABEL[e.mode]}`}
                      {e.mode === "seleccionado" && ` (${e.staff.length})`}
                    </p>
                    {e.notes && <p className="mt-1 text-[12px] whitespace-pre-line opacity-80">{e.notes}</p>}
                    {!readOnly && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" className="btn-secondary min-h-[44px]" onClick={() => onEdit(e)}>
                          Editar
                        </button>
                        <button type="button" className="btn-secondary min-h-[44px]" disabled={pending} onClick={() => toggle(e)}>
                          {e.active ? "Desactivar" : "Activar"}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {error}
            </p>
          )}
          {readOnly ? (
            <p className="text-[12.5px] text-amber-800">{readOnlyReason}</p>
          ) : (
            <button type="button" className="btn-primary w-full justify-center" onClick={onAdd}>
              + Agregar feriado o jornada este día
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Valores por defecto según el tipo de día (feriado laborable: 07–13, sin almuerzo, rotativo, 5 min). */
function defaultsFor(kind: DayKind) {
  switch (kind) {
    case "feriado_nacional":
    case "feriado_local":
      return { entryTime: "07:00", exitTime: "13:00", lunchEnabled: false, lunchMinutes: 60, toleranceMinutes: "5", mode: "rotativa" as const };
    case "cerrado":
      return { entryTime: "", exitTime: "", lunchEnabled: false, lunchMinutes: 60, toleranceMinutes: "", mode: "rotativa" as const };
    default:
      return { entryTime: "07:00", exitTime: "17:00", lunchEnabled: true, lunchMinutes: 60, toleranceMinutes: "5", mode: "obligatoria" as const };
  }
}

function EntryForm({
  entry,
  date,
  branches,
  employees,
  saveAction,
  onClose,
}: {
  entry: CalendarEntry | null;
  date: string;
  branches: Branch[];
  employees: Employee[];
  saveAction: CalendarViewProps["saveAction"];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fe, setFe] = useState<Record<string, string>>({});
  const initKind: DayKind = entry?.kind ?? "feriado_nacional";
  const d0 = defaultsFor(initKind);
  const [f, setF] = useState({
    name: entry?.name ?? "",
    date: entry?.date ?? date,
    kind: initKind,
    branchId: entry?.branchId ?? "",
    entryTime: entry ? hhmm(entry.entryTime) : d0.entryTime,
    exitTime: entry ? hhmm(entry.exitTime) : d0.exitTime,
    lunchEnabled: entry?.lunchEnabled ?? d0.lunchEnabled,
    lunchMinutes: entry?.lunchMinutes ?? d0.lunchMinutes,
    toleranceMinutes: entry ? (entry.toleranceMinutes === null ? "" : String(entry.toleranceMinutes)) : d0.toleranceMinutes,
    mode: entry?.mode ?? d0.mode,
    notes: entry?.notes ?? "",
    active: entry?.active ?? true,
    staff: entry?.staff ?? [],
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((cur) => ({ ...cur, [k]: v }));
  const closed = f.kind === "cerrado";
  const visibleStaff = f.branchId ? employees.filter((e) => e.branch_id === f.branchId) : employees;

  const submit = () =>
    start(async () => {
      setError(null);
      setFe({});
      const r = await saveAction({
        id: entry?.id ?? null,
        date: f.date,
        name: f.name,
        kind: f.kind,
        branchId: f.branchId || null,
        entryTime: closed ? null : f.entryTime || null,
        exitTime: closed ? null : f.exitTime || null,
        lunchEnabled: !closed && f.lunchEnabled,
        lunchMinutes: !closed && f.lunchEnabled ? Number(f.lunchMinutes) : null,
        toleranceMinutes: closed || f.toleranceMinutes === "" ? null : Number(f.toleranceMinutes),
        mode: f.mode,
        notes: f.notes.trim() || null,
        active: f.active,
        staff: f.mode === "seleccionado" ? f.staff : [],
      });
      if (!r.ok) {
        setError(r.error);
        setFe(r.fieldErrors ?? {});
        return;
      }
      router.refresh();
      onClose();
    });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center jc-overlay overflow-y-auto p-4 sm:p-10" role="dialog" aria-modal="true" aria-label={entry ? "Editar día" : "Agregar día"} onClick={onClose}>
      <form
        className="jc-modal w-full max-w-lg"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending) submit();
        }}
        noValidate
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{entry ? "Editar día" : "Agregar feriado o jornada"}</h2>
            <p className="text-sm text-slate-500">Se aplica desde que se guarda; no cambia marcaciones ya registradas.</p>
          </div>
          <button type="button" onClick={onClose} className="btn-secondary h-[34px] w-[34px] px-0 text-base" aria-label="Cerrar">
            ✕
          </button>
        </div>
        <div className="grid gap-3 px-6 py-5 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="cal-name">Nombre</label>
            <input id="cal-name" className="input" value={f.name} maxLength={80} placeholder="Ej.: Fundación de Quito" onChange={(e) => set("name", e.target.value)} />
            <FieldError message={fe.name} />
          </div>
          <div>
            <label className="label" htmlFor="cal-date">Fecha</label>
            <input id="cal-date" type="date" className="input" value={f.date} onChange={(e) => set("date", e.target.value)} />
            <FieldError message={fe.date} />
          </div>
          <div>
            <label className="label" htmlFor="cal-kind">Tipo</label>
            <select
              id="cal-kind"
              className="input"
              value={f.kind}
              onChange={(e) => {
                const kind = e.target.value as DayKind;
                const d = defaultsFor(kind);
                setF((cur) => ({ ...cur, kind, ...(entry ? {} : d), ...(kind === "cerrado" ? { entryTime: "", exitTime: "", lunchEnabled: false } : {}) }));
              }}
            >
              {DAY_KINDS.map((k) => (
                <option key={k} value={k}>{DAY_KIND_LABEL[k]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="cal-branch">Sucursal</label>
            <select id="cal-branch" className="input" value={f.branchId} onChange={(e) => set("branchId", e.target.value)}>
              <option value="">Ambas</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <FieldError message={fe.branchId} />
          </div>
          <div>
            <label className="label" htmlFor="cal-mode">Modalidad</label>
            <select id="cal-mode" className="input" value={f.mode} onChange={(e) => set("mode", e.target.value as (typeof ATTENDANCE_MODES)[number])} disabled={closed}>
              {ATTENDANCE_MODES.map((k) => (
                <option key={k} value={k}>{MODE_LABEL[k]}</option>
              ))}
            </select>
          </div>
          {!closed && (
            <>
              <div>
                <label className="label" htmlFor="cal-in">Entrada</label>
                <input id="cal-in" type="time" className="input" value={f.entryTime} onChange={(e) => set("entryTime", e.target.value)} />
                <FieldError message={fe.entryTime} />
              </div>
              <div>
                <label className="label" htmlFor="cal-out">Salida</label>
                <input id="cal-out" type="time" className="input" value={f.exitTime} onChange={(e) => set("exitTime", e.target.value)} />
                <FieldError message={fe.exitTime} />
              </div>
              <label className="flex min-h-[44px] items-center gap-2 text-slate-700">
                <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f.lunchEnabled} onChange={(e) => set("lunchEnabled", e.target.checked)} />
                Con almuerzo
              </label>
              <div>
                <label className="label" htmlFor="cal-lunch">Duración del almuerzo (min)</label>
                <input id="cal-lunch" type="number" inputMode="numeric" min={1} max={180} className="input" value={f.lunchMinutes ?? ""} disabled={!f.lunchEnabled} onChange={(e) => set("lunchMinutes", Number(e.target.value))} />
                <FieldError message={fe.lunchMinutes} />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="cal-tol">Tolerancia de entrada (min)</label>
                <input id="cal-tol" type="number" inputMode="numeric" min={0} max={60} placeholder="Vacío = la general" className="input" value={f.toleranceMinutes} onChange={(e) => set("toleranceMinutes", e.target.value)} />
                <p className="mt-1 text-[11.5px] text-slate-500">Puede ser 0. Vacío usa la tolerancia general vigente.</p>
                <FieldError message={fe.toleranceMinutes} />
              </div>
            </>
          )}
          {f.mode === "seleccionado" && !closed && (
            <fieldset className="sm:col-span-2">
              <legend className="label">Personal seleccionado (solo ellos pueden marcar y deben asistir)</legend>
              <div className="grid max-h-48 gap-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
                {visibleStaff.map((e) => (
                  <label key={e.id} className="flex min-h-[40px] items-center gap-2 text-slate-700">
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-brand-600"
                      checked={f.staff.includes(e.id)}
                      onChange={(ev) => set("staff", ev.target.checked ? [...f.staff, e.id] : f.staff.filter((x) => x !== e.id))}
                    />
                    {e.full_name}
                  </label>
                ))}
              </div>
              <FieldError message={fe.staff} />
            </fieldset>
          )}
          <div className="sm:col-span-2">
            <label className="label" htmlFor="cal-notes">Observaciones</label>
            <textarea id="cal-notes" className="input min-h-[72px]" maxLength={500} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
            <FieldError message={fe.notes} />
          </div>
          <label className="flex min-h-[44px] items-center gap-2 text-slate-700 sm:col-span-2">
            <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f.active} onChange={(e) => set("active", e.target.checked)} />
            Activo (si está desactivado, el día se calcula con el horario general)
          </label>
          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800 sm:col-span-2">
              {error}
            </p>
          )}
        </div>
        <div className="jc-modal-actions flex flex-col-reverse gap-2 border-t border-slate-200 px-6 py-4 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary min-h-[44px]" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn-primary min-h-[44px] justify-center" disabled={pending}>
            {pending ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </div>
  );
}
