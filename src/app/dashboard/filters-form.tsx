"use client";

import { useRef, useState, type ReactNode } from "react";
import {
  DAY_TYPE_FILTER_LABEL,
  DAY_TYPE_FILTERS,
  STATE_FILTER_LABEL,
  STATE_FILTERS,
  type DayTypeFilter,
  type StateFilter,
} from "@/lib/attendance/filters";

type Props = {
  view: "lista" | "resumen";
  from: string;
  to: string;
  branchId: string;
  employeeId: string;
  onlyIssues: boolean;
  dayType?: DayTypeFilter;
  state?: StateFilter;
  branches: { id: string; name: string }[];
  employees: { id: string; full_name: string; branch_id: string; active: boolean }[];
  children?: ReactNode;
};

/** Filtros de Asistencia: se aplican solos al cambiar cualquier campo (sin botón). */
export function FiltersForm(props: Props) {
  const formRef = useRef<HTMLFormElement>(null);
  const [branch, setBranch] = useState(props.branchId);
  const [employee, setEmployee] = useState(props.employeeId);
  // En el teléfono los campos van plegados detrás de un resumen; en escritorio siempre se ven.
  const [open, setOpen] = useState(false);
  const branchLabel = props.branches.find((b) => b.id === props.branchId)?.name ?? "Todas las sucursales";
  const employeeLabel = props.employees.find((e) => e.id === props.employeeId)?.full_name;
  const sameDay = props.from === props.to;
  const fmt = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
  const visible = branch ? props.employees.filter((e) => e.branch_id === branch) : props.employees;

  const submit = () => formRef.current?.requestSubmit();

  return (
    <form
      ref={formRef}
      method="get"
      className="card jc-filters mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end xl:grid-cols-[auto_auto_1fr_1fr_1fr_1fr_auto]"
    >
      {props.view === "resumen" && <input type="hidden" name="vista" value="resumen" />}
      <button
        type="button"
        className="jc-filter-toggle sm:col-span-2 md:hidden"
        aria-expanded={open}
        aria-controls="filtros-campos"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="min-w-0 text-left">
          <span className="block text-[11px] font-medium tracking-[0.08em] text-slate-500 uppercase">Filtros</span>
          <span className="block truncate text-[14px] text-slate-900">
            {sameDay ? fmt(props.from) : `${fmt(props.from)} – ${fmt(props.to)}`} · {branchLabel}
            {employeeLabel ? ` · ${employeeLabel}` : ""}
            {props.dayType && props.dayType !== "todas" ? ` · ${DAY_TYPE_FILTER_LABEL[props.dayType]}` : ""}
            {props.state && props.state !== "todos" ? ` · ${STATE_FILTER_LABEL[props.state]}` : ""}
            {props.onlyIssues ? " · Solo novedades" : ""}
          </span>
        </span>
        <span aria-hidden className={`text-lg transition-transform ${open ? "rotate-180" : ""}`}>⌄</span>
      </button>
      <div id="filtros-campos" className={open ? "contents" : "hidden md:contents"}>
      <div>
        <label className="label" htmlFor="desde">Desde</label>
        <input id="desde" name="desde" type="date" defaultValue={props.from} className="input" onChange={(e) => e.target.value >= "2000" && submit()} />
      </div>
      <div>
        <label className="label" htmlFor="hasta">Hasta</label>
        <input id="hasta" name="hasta" type="date" defaultValue={props.to} className="input" onChange={(e) => e.target.value >= "2000" && submit()} />
      </div>
      <div>
        <label className="label" htmlFor="sucursal">Sucursal</label>
        <select
          id="sucursal"
          name="sucursal"
          value={branch}
          className="input"
          onChange={(e) => {
            const b = e.target.value;
            setBranch(b);
            // Si el empleado elegido es de otra sucursal, vuelve a "Todos".
            const emp = props.employees.find((x) => x.id === employee);
            if (b && emp && emp.branch_id !== b) setEmployee("");
            setTimeout(submit, 0);
          }}
        >
          <option value="">Todas</option>
          {props.branches.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="empleado">Empleado</label>
        <select
          id="empleado"
          name="empleado"
          value={employee}
          className="input"
          onChange={(e) => {
            setEmployee(e.target.value);
            setTimeout(submit, 0);
          }}
        >
          <option value="">Todos</option>
          {visible.map((e) => (
            <option key={e.id} value={e.id}>
              {e.full_name}
              {e.active ? "" : " (inactivo)"}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="jornada">Tipo de jornada</label>
        <select id="jornada" name="jornada" defaultValue={props.dayType ?? "todas"} className="input" onChange={submit}>
          {DAY_TYPE_FILTERS.map((d) => (
            <option key={d} value={d}>{DAY_TYPE_FILTER_LABEL[d]}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="estado">Estado</label>
        <select id="estado" name="estado" defaultValue={props.state ?? "todos"} className="input" onChange={submit}>
          {STATE_FILTERS.map((d) => (
            <option key={d} value={d}>{STATE_FILTER_LABEL[d]}</option>
          ))}
        </select>
      </div>
      <label className="jc-check flex h-[38px] cursor-pointer items-center gap-2 rounded-[10px] border border-slate-200 px-3 text-[12.5px] whitespace-nowrap text-slate-700">
        <input
          type="checkbox"
          name="novedades"
          value="1"
          defaultChecked={props.onlyIssues}
          className="h-4 w-4 accent-brand-600"
          onChange={submit}
        />
        Solo novedades
      </label>
      </div>
      {props.children}
    </form>
  );
}
