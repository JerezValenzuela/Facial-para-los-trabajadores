"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { EmptyState } from "@/components/ui";
import { Switch } from "@/components/switch";
import { PIN_STATE, type PinState } from "@/lib/pin/state";
import type { IdentityWorker } from "@/lib/pin/overview";
import { setPinEnabledAction, unlockPinAction } from "./actions";
import { CreatePinDialog, Dialog, ResetPinDialog } from "./pin-dialogs";

const FACE = {
  registrado: { label: "Rostro registrado", dot: "bg-emerald-500" },
  pendiente: { label: "Rostro pendiente de registrar", dot: "bg-amber-500" },
  sin_consentimiento: { label: "Sin consentimiento biométrico", dot: "bg-slate-300" },
} as const;

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

type Open = { kind: "crear" | "restablecer" | "preguntar"; person: IdentityWorker } | null;

/** Lista de trabajadores con su método de identificación y las opciones del PIN. */
export function IdentitySettings({ workers, pinReady }: { workers: IdentityWorker[]; pinReady: boolean }) {
  const [search, setSearch] = useState("");
  const [branch, setBranch] = useState("");
  const [state, setState] = useState<PinState | "">("");
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [, start] = useTransition();

  const branches = useMemo(() => [...new Map(workers.map((w) => [w.branchId, w.branchName]))], [workers]);
  const list = workers.filter(
    (w) => (!branch || w.branchId === branch) && (!state || w.pin === state) && (!search.trim() || plain(w.name).includes(plain(search.trim()))),
  );
  const on = workers.filter((w) => w.pin !== "deshabilitado").length;
  const kpis = [
    ["Trabajadores", workers.length],
    ["PIN habilitado", on],
    ["PIN deshabilitado", workers.length - on],
    ["Pendientes de crear PIN", workers.filter((w) => w.pin === "pendiente").length],
  ] as const;

  function toggle(person: IdentityWorker, next: boolean) {
    setBusy(person.id);
    setNote(null);
    start(async () => {
      const r = await setPinEnabledAction(person.id, next);
      setBusy(null);
      if (!r.ok) return setNote({ ok: false, text: r.error });
      if (!next) return setNote({ ok: true, text: `PIN de ${person.name} desactivado. Si lo reactivas, vuelve a servir el mismo.` });
      if (r.data?.hasPin) return setNote({ ok: true, text: `PIN de ${person.name} activado. Sigue siendo el que ya tenía.` });
      setOpen({ kind: "preguntar", person });
    });
  }
  function unlock(person: IdentityWorker) {
    setBusy(person.id);
    start(async () => {
      const r = await unlockPinAction(person.id);
      setBusy(null);
      setNote(r.ok ? { ok: true, text: `PIN de ${person.name} desbloqueado.` } : { ok: false, text: r.error });
    });
  }

  return (
    <>
      <div className="jc-stagger mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map(([label, value]) => (
          <div key={label} className="jc-kpi text-slate-900">
            <p className="text-[11px] font-medium tracking-[0.08em] text-slate-500 uppercase">{label}</p>
            <p className="jc-kpi-value text-[28px] leading-tight font-semibold tracking-tight">{value}</p>
          </div>
        ))}
      </div>

      <div className="card jc-filters mb-4 grid gap-3 sm:grid-cols-[minmax(200px,1fr)_200px_280px]">
        <label>
          <span className="label">Buscar trabajador</span>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Escribe un nombre" className="input" />
        </label>
        <label>
          <span className="label">Sucursal</span>
          <select value={branch} onChange={(e) => setBranch(e.target.value)} className="input">
            <option value="">Todas</option>
            {branches.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Estado del PIN</span>
          <select value={state} onChange={(e) => setState(e.target.value as PinState | "")} className="input">
            <option value="">Todos</option>
            {Object.entries(PIN_STATE).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div aria-live="polite">
        {note && (
          <p role={note.ok ? "status" : "alert"} className={`mb-4 rounded-2xl px-4 py-3 text-sm font-medium ${note.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
            {note.text}
          </p>
        )}
      </div>

      {list.length === 0 ? (
        <EmptyState title="No hay trabajadores con estos filtros" />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(340px,1fr))]" aria-label="Trabajadores">
          {list.map((w) => {
            const enabled = w.pin !== "deshabilitado";
            const st = PIN_STATE[w.pin];
            return (
              <li key={w.id} className="card flex flex-col gap-3.5 p-4">
                <div className="flex items-center gap-3">
                  {w.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={w.photoUrl} alt="" className="h-14 w-14 shrink-0 rounded-2xl border border-slate-200 object-cover" />
                  ) : (
                    <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-slate-200 bg-slate-100 text-base font-medium text-slate-600">
                      {initials(w.name)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <Link href={`/dashboard/empleados/${w.id}`} className="block truncate text-[15.5px] font-semibold text-slate-900 hover:underline">
                      {w.name}
                    </Link>
                    <p className="truncate text-[13px] text-slate-500">
                      {w.branchName} · {w.position}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 py-1 pr-1.5 pl-3.5">
                  <p className="text-[13.5px] font-medium text-slate-700">{enabled ? "Facial + PIN de respaldo + fotografía" : "Reconocimiento facial habitual"}</p>
                  <Switch checked={enabled} disabled={busy === w.id || (!enabled && !pinReady)} onChange={(next) => toggle(w, next)} label={`PIN de respaldo de ${w.name}`} />
                </div>

                <div className="space-y-2 px-0.5 text-[13.5px] text-slate-700">
                  <p className="flex items-center gap-2.5">
                    <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${FACE[w.face].dot}`} />
                    {FACE[w.face].label}
                  </p>
                  <p className="flex items-start gap-2.5">
                    <span aria-hidden className={`mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full ${st.dot}`} />
                    <span>
                      {st.label}
                      {w.pin === "configurado" && w.pinSetAt && <span className="block text-[12.5px] text-slate-500">Creado el {w.pinSetAt}</span>}
                      {w.pin === "bloqueado" && <span className="block text-[12.5px] text-slate-500">Se desbloquea solo en 5 minutos. Su rostro sigue funcionando.</span>}
                    </span>
                  </p>
                </div>
                {w.similarTo.length > 0 && (
                  <p className="text-[13px] text-amber-900">Rostro parecido al de {w.similarTo.join(", ")} (confirmado: personas diferentes).</p>
                )}

                {enabled && (
                  <div className="mt-auto flex flex-wrap justify-end gap-2">
                    {w.pin === "bloqueado" && (
                      <button type="button" className="btn-secondary" disabled={busy === w.id} onClick={() => unlock(w)}>
                        Desbloquear
                      </button>
                    )}
                    {w.pin === "pendiente" ? (
                      <button type="button" className="btn-primary" disabled={!pinReady} onClick={() => setOpen({ kind: "crear", person: w })}>
                        Crear PIN
                      </button>
                    ) : (
                      <button type="button" className="btn-secondary" disabled={!pinReady} onClick={() => setOpen({ kind: "restablecer", person: w })}>
                        Restablecer PIN
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {open?.kind === "preguntar" && (
        <Dialog title="Crear el PIN ahora" onClose={() => setOpen(null)}>
          <div className="space-y-4 p-6">
            <h2 className="text-lg font-semibold text-slate-900">PIN activado para {open.person.name}</h2>
            <p className="text-sm text-slate-600">
              Falta que cree su código. Si está contigo, puede hacerlo ahora en esta pantalla. Mientras tanto seguirá marcando con su rostro como siempre.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setOpen(null)}>
                Después
              </button>
              <button type="button" className="btn-primary" onClick={() => setOpen({ kind: "crear", person: open.person })}>
                Crear PIN ahora
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {open?.kind === "crear" && (
        <CreatePinDialog
          key={open.person.id}
          person={open.person}
          onClose={() => setOpen(null)}
          onDone={() => setNote({ ok: true, text: `${open.person.name} ya tiene su PIN.` })}
        />
      )}
      {open?.kind === "restablecer" && (
        <ResetPinDialog
          person={open.person}
          onClose={() => setOpen(null)}
          onDone={(text) => setNote({ ok: true, text })}
          onWorkerCreates={() => setOpen({ kind: "crear", person: open.person })}
        />
      )}
    </>
  );
}
