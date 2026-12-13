"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { IconDownload } from "@/components/icons";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/**
 * «Descargar Excel» con selector de período: los filtros actuales (rango, sucursal,
 * trabajador, tipo de jornada), un mes completo o un año completo. La sucursal, el
 * trabajador y el tipo de jornada se conservan; el servidor vuelve a validar todo.
 */
export function ExportMenu({
  exportPath,
  query,
  viewQuery,
  from,
  to,
  today,
}: {
  exportPath: string;
  query: string;
  viewQuery: string;
  from: string;
  to: string;
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"filtros" | "mes" | "anio">("filtros");
  const [month, setMonth] = useState(to.slice(0, 7));
  const [year, setYear] = useState(to.slice(0, 4));
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({});

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    // El panel va en un portal (por encima de los filtros) y se ubica bajo el botón.
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const mobile = window.innerWidth < 768;
      setPos(mobile ? { top: r.bottom + 8, left: 12, right: 12 } : { top: r.bottom + 8, right: Math.max(12, window.innerWidth - r.right), width: 320 });
    };
    place();
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  const params = new URLSearchParams(query);
  if (mode === "mes" && /^\d{4}-\d{2}$/.test(month)) params.set("mes", month);
  if (mode === "anio") params.set("anio", year);
  const href = `${exportPath}?${params.toString()}${viewQuery}`;
  const thisYear = Number(today.slice(0, 4));
  const years = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2];
  const fmt = (d: string) => d.split("-").reverse().join("/");
  const [my, mm] = month.split("-").map(Number);

  return (
    <div ref={ref} className="relative max-md:w-full">
      <button
        type="button"
        className="btn-primary max-md:w-full"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
      >
        <IconDownload className="h-4 w-4" /> Descargar Excel
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Descargar Excel"
          style={pos}
          className="card fixed z-50 p-4 text-left shadow-2xl"
        >
          <p className="mb-2 text-sm font-semibold text-slate-900">Período del Excel</p>
          <fieldset className="grid gap-2 text-[13px] text-slate-700">
            <legend className="sr-only">Período</legend>
            <label className="flex min-h-[44px] items-center gap-2">
              <input type="radio" name="periodo" checked={mode === "filtros"} onChange={() => setMode("filtros")} className="h-4 w-4 accent-brand-600" />
              Filtros actuales ({from === to ? fmt(from) : `${fmt(from)} – ${fmt(to)}`})
            </label>
            <label className="flex min-h-[44px] items-center gap-2">
              <input type="radio" name="periodo" checked={mode === "mes"} onChange={() => setMode("mes")} className="h-4 w-4 accent-brand-600" />
              Mes completo
              <input
                type="month"
                aria-label="Mes"
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  setMode("mes");
                }}
                className="input ml-auto w-[168px]"
              />
            </label>
            <label className="flex min-h-[44px] items-center gap-2">
              <input type="radio" name="periodo" checked={mode === "anio"} onChange={() => setMode("anio")} className="h-4 w-4 accent-brand-600" />
              Año completo
              <select
                aria-label="Año"
                value={year}
                onChange={(e) => {
                  setYear(e.target.value);
                  setMode("anio");
                }}
                className="input ml-auto w-[168px]"
              >
                {years.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </label>
          </fieldset>
          <p className="mt-2 text-[11.5px] text-slate-500">
            Se mantienen la sucursal, el trabajador y el tipo de jornada elegidos en los filtros.
            {mode === "mes" && my ? ` Mes: ${MONTHS[mm - 1]} de ${my}.` : ""}
          </p>
          <a href={href} className="btn-primary mt-3 w-full justify-center" onClick={() => setOpen(false)}>
            <IconDownload className="h-4 w-4" /> Descargar .xlsx
          </a>
        </div>,
        document.querySelector(".jc-dash") ?? document.body,
      )}
    </div>
  );
}
