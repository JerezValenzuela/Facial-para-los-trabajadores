"use client";

import { useState, useTransition } from "react";
import { Switch } from "@/components/switch";
import { setPinEnabledAction } from "@/app/dashboard/configuracion-asistencia/actions";
import { CreatePinDialog, Dialog } from "@/app/dashboard/configuracion-asistencia/pin-dialogs";
import { PIN_STATE } from "@/lib/pin/state";
import type { PinPerson, SimilarWorker } from "./actions";

function Photo({ src, caption, mirrored = false }: { src: string | null; caption: string; mirrored?: boolean }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={caption} className={`aspect-square w-full max-w-[210px] rounded-2xl border border-slate-200 object-cover ${mirrored ? "-scale-x-100" : ""}`} />
  ) : (
    <span className="grid aspect-square w-full max-w-[210px] place-items-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3 text-center text-[13px] text-slate-500">
      Sin fotografía disponible
    </span>
  );
}

/** «Posible coincidencia facial»: el administrador compara y decide. */
export function SimilarFaceDialog({
  newName,
  newPhoto,
  similar,
  pending,
  onCancel,
  onRecapture,
  onConfirm,
}: {
  newName: string;
  /** Vista previa local de la captura (solo existe en este navegador). */
  newPhoto: string | null;
  similar: SimilarWorker[];
  pending: boolean;
  onCancel: () => void;
  onRecapture: () => void;
  onConfirm: () => void;
}) {
  const [sure, setSure] = useState(false);
  return (
    <Dialog title="Posible coincidencia facial" onClose={onCancel} dismissable={false}>
      <div className="border-b border-slate-200 px-6 py-5">
        <h2 className="text-xl font-semibold text-slate-900">Posible coincidencia facial</h2>
        <p className="mt-1.5 text-[14.5px] text-slate-600">
          El rostro que intentas registrar presenta similitudes con otro trabajador de esta sucursal. Verifica que se trate de personas
          diferentes antes de continuar.
        </p>
      </div>
      <div className="space-y-5 px-6 py-5">
        {similar.map((s) => (
          <div key={s.id} className="grid grid-cols-2 gap-4">
            <figure>
              <Photo src={newPhoto} caption={`Captura de ${newName}`} mirrored />
              <figcaption className="mt-2 text-sm">
                <span className="block text-[13px] text-slate-500">Se está registrando</span>
                <span className="block font-semibold text-slate-900">{newName}</span>
              </figcaption>
            </figure>
            <figure>
              <Photo src={s.photoUrl} caption={`Última foto de ${s.name}`} />
              <figcaption className="mt-2 text-sm">
                <span className="block text-[13px] text-slate-500">Ya registrado</span>
                <span className="block font-semibold text-slate-900">{s.name}</span>
                <span className="block text-slate-600">Sucursal {s.branchName}</span>
              </figcaption>
            </figure>
            <p className="col-span-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[13.5px] text-slate-600">
              Diferencia medida entre los rostros: <b className="tabular-nums">{s.distance.toFixed(2)}</b>. El sistema avisa cuando es menor que{" "}
              <b className="tabular-nums">{s.threshold.toFixed(2)}</b>; mientras más baja, más parecidos.
              {s.authorizedBefore && " Un administrador ya confirmó antes que son personas diferentes."}
            </p>
          </div>
        ))}
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-[14.5px] font-medium text-amber-900">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" />
          Verifiqué en persona que {similar.length > 1 ? "son personas diferentes" : `${newName} y ${similar[0].name} son personas diferentes`}. Esta autorización
          queda registrada a mi nombre.
        </label>
      </div>
      <div className="jc-modal-actions flex flex-col-reverse gap-2 border-t border-slate-200 px-6 py-4 sm:flex-row sm:flex-wrap sm:justify-end">
        <button type="button" className="btn-ghost" disabled={pending} onClick={onCancel}>
          Cancelar registro
        </button>
        <button type="button" className="btn-secondary" disabled={pending} onClick={onRecapture}>
          Volver a capturar el rostro
        </button>
        <button type="button" className="btn-primary" disabled={!sure || pending} onClick={onConfirm}>
          {pending ? "Guardando…" : "Son personas diferentes, continuar"}
        </button>
      </div>
    </Dialog>
  );
}

/** «Configuración de identificación adicional»: activar el PIN a quien se quiera. */
export function OfferPinDialog({ people: initial, onClose }: { people: PinPerson[]; onClose: () => void }) {
  const [people, setPeople] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [warned, setWarned] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState<PinPerson | null>(null);
  const [, start] = useTransition();
  const anyOn = people.some((p) => p.pin !== "deshabilitado");
  const patch = (id: string, p: Partial<PinPerson>) => setPeople((list) => list.map((x) => (x.id === id ? { ...x, ...p } : x)));

  function toggle(p: PinPerson, next: boolean) {
    setBusy(p.id);
    setError(null);
    setWarned(false);
    start(async () => {
      const r = await setPinEnabledAction(p.id, next);
      setBusy(null);
      if (!r.ok) return setError(r.error);
      patch(p.id, { pin: next ? (r.data?.hasPin ? "configurado" : "pendiente") : "deshabilitado", hasPin: Boolean(r.data?.hasPin) });
    });
  }

  if (creating) {
    return <CreatePinDialog person={creating} onClose={() => setCreating(null)} onDone={() => patch(creating.id, { pin: "configurado", hasPin: true })} />;
  }
  return (
    <Dialog title="Configuración de identificación adicional" onClose={onClose} dismissable={false}>
      <div className="border-b border-slate-200 px-6 py-5">
        <h2 className="text-xl font-semibold text-slate-900">Configuración de identificación adicional</h2>
        <p className="mt-1.5 text-[14.5px] text-slate-600">
          Debido a la similitud facial detectada, recomendamos habilitar un PIN personal para evitar confusiones durante las marcaciones.
        </p>
      </div>
      <ul className="space-y-3 px-6 py-5">
        {people.map((p) => (
          <li key={p.id} className="rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 truncate text-[15.5px] font-semibold text-slate-900">{p.name}</p>
              <Switch checked={p.pin !== "deshabilitado"} disabled={busy === p.id} onChange={(next) => toggle(p, next)} label={`Activar PIN de respaldo de ${p.name}`} />
            </div>
            <div className="mt-1 flex min-h-9 flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-[13px] text-slate-600">
                <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${PIN_STATE[p.pin].dot}`} />
                {PIN_STATE[p.pin].label}
                {p.pin === "deshabilitado" && p.hasPin && " (conserva el que ya tenía)"}
              </p>
              {p.pin === "pendiente" && (
                <button type="button" className="btn-secondary" onClick={() => setCreating(p)}>
                  Crear PIN ahora
                </button>
              )}
            </div>
          </li>
        ))}
        {error && (
          <li role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </li>
        )}
        {warned && !anyOn && (
          <li role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[14px] text-amber-900">
            Sin PIN, cuando la cámara no distinga a estas personas la marcación se rechazará y tendrán que volver a intentarlo o pedirte ayuda. Puedes activarlo
            después en Configuración de asistencia.
          </li>
        )}
      </ul>
      <div className="jc-modal-actions flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
        {anyOn ? (
          <button type="button" className="btn-primary" onClick={onClose}>
            Terminar
          </button>
        ) : (
          <button type="button" className="btn-secondary" onClick={() => (warned ? onClose() : setWarned(true))}>
            {warned ? "Entiendo, continuar sin PIN" : "Continuar sin activar ningún PIN"}
          </button>
        )}
      </div>
    </Dialog>
  );
}
