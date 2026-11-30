"use client";

import { useRef, useState, type ReactNode } from "react";

type Props = {
  view: "lista" | "resumen";
  from: string;
  to: string;
  branchId: string;
  employeeId: string;
  onlyIssues: boolean;
  branches: { id: string; name: string }[];
  employees: { id: string; full_name: string; branch_id: string; active: boolean }[];
  children?: ReactNode;
};

/** Filtros de Asistencia: se aplican solos al cambiar cualquier campo (sin botón). */
export function FiltersForm(props: Props) {
  const formRef = useRef<HTMLFormElement>(null);
  const [branch, setBranch] = useState(props.branchId);
  const [employee, setEmployee] = useState(props.employeeId);
  const visible = branch ? props.employees.filter((e) => e.branch_id === branch) : props.employees;

  const submit = () => formRef.current?.requestSubmit();

  return (
    <form
      ref={formRef}
      method="get"
      className="card jc-filters mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[auto_auto_1fr_1fr_auto] lg:items-end"
    >
      {props.view === "resumen" && <input type="hidden" name="vista" value="resumen" />}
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
      <label className="flex h-[38px] cursor-pointer items-center gap-2 rounded-[10px] border border-slate-200 px-3 text-[12.5px] whitespace-nowrap text-slate-700">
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
      {props.children}
    </form>
  );
}
