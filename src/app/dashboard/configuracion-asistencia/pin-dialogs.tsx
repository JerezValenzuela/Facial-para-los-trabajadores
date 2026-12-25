"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PinPad } from "@/components/pin-pad";
import { resetPinAction, savePinAction, startPinSetupAction } from "./actions";

/** Ventana del panel (por encima de todo, con el estilo de siempre). */
export function Dialog({
  title,
  onClose,
  children,
  dismissable = true,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** false = no se cierra tocando fuera ni con Escape (hay que elegir una opción). */
  dismissable?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  useEffect(() => {
    if (!dismissable) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismissable, onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="jc-overlay fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-8"
      onClick={() => dismissable && onClose()}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="jc-modal w-full max-w-lg outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    // Dentro del panel, para conservar sus colores y su tipografía.
    document.querySelector(".jc-dash") ?? document.body,
  );
}

type Person = { id: string; name: string };

/**
 * El trabajador crea su PIN con el administrador presente. Pide el código dos veces, nunca lo
 * muestra y no lo guarda en el navegador. La autorización sirve una sola vez, 10 minutos: si se
 * cierra a la mitad no queda nada guardado y se puede volver a empezar.
 */
export function CreatePinDialog({ person, onClose, onDone }: { person: Person; onClose: () => void; onDone: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  const [digits, setDigits] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    start(async () => {
      const r = await startPinSetupAction(person.id);
      if (r.ok && r.data) setToken(r.data.token);
      else setError(r.ok ? "No se pudo iniciar." : r.error);
    });
  }, [person.id]);

  function complete(code: string) {
    setError(null);
    if (first === null) {
      // Pequeña pausa para que se vea la cuarta casilla llena.
      window.setTimeout(() => {
        setFirst(code);
        setDigits("");
      }, 150);
      return;
    }
    if (code !== first) {
      setFirst(null);
      setDigits("");
      setError("Los dos códigos no coinciden. Empieza otra vez.");
      return;
    }
    start(async () => {
      const r = await savePinAction({ employeeId: person.id, pin: first, confirm: code, token });
      setFirst(null);
      setDigits("");
      if (r.ok) {
        setSaved(true);
        onDone();
      } else setError(r.error);
    });
  }

  const firstName = person.name.split(/\s+/)[0];
  return (
    <Dialog title={`Crear PIN de ${person.name}`} onClose={onClose} dismissable={false}>
      <div className="flex flex-col items-center gap-5 px-6 py-7 text-center">
        <p className="text-sm font-medium text-slate-500">{person.name}</p>
        {saved ? (
          <>
            <h2 className="text-2xl font-semibold text-slate-900">¡Listo, {firstName}!</h2>
            <p className="max-w-sm text-[15px] text-slate-600">
              Tu PIN quedó guardado. Recuérdalo y no lo compartas: solo se te pedirá si la cámara no logra reconocerte bien.
            </p>
            <button type="button" className="btn-primary min-h-12 px-8 text-base" onClick={onClose}>
              Terminar
            </button>
          </>
        ) : (
          <>
            <div>
              <h2 className="text-2xl font-semibold text-slate-900">{first === null ? "Crea tu PIN personal" : "Confirma tu PIN"}</h2>
              <p className="mt-1.5 text-[15px] text-slate-600">
                {first === null ? "Introduce un código de cuatro dígitos que puedas recordar." : "Escribe otra vez los mismos cuatro números."}
              </p>
            </div>
            <PinPad label="PIN" value={digits} disabled={pending || !token} onChange={setDigits} onComplete={complete} onCancel={onClose} />
            <p role={error ? "alert" : undefined} aria-live="polite" className={`min-h-5 text-sm font-medium ${error ? "text-red-700" : "text-slate-500"}`}>
              {error ?? (pending ? (token ? "Guardando…" : "Preparando…") : "Nadie podrá ver este código después, ni el administrador.")}
            </p>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** RESTABLECER PIN: el administrador pone uno nuevo, o autoriza al trabajador a crearlo. */
export function ResetPinDialog({
  person,
  onClose,
  onDone,
  onWorkerCreates,
}: {
  person: Person;
  onClose: () => void;
  onDone: (message: string) => void;
  /** El PIN anterior ya quedó invalidado: abrir la pantalla para que el trabajador cree el nuevo. */
  onWorkerCreates: () => void;
}) {
  const [mode, setMode] = useState<"elegir" | "admin">("elegir");
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const only = (v: string) => v.replace(/[^0-9]/g, "").slice(0, 4);

  function saveByAdmin() {
    setError(null);
    if (pin.length !== 4) return setError("El PIN debe tener exactamente cuatro números.");
    if (pin !== confirm) return setError("Los dos códigos no coinciden.");
    start(async () => {
      const r = await savePinAction({ employeeId: person.id, pin, confirm });
      if (!r.ok) return setError(r.error);
      setPin("");
      setConfirm("");
      onDone(`PIN de ${person.name} cambiado. El anterior ya no funciona.`);
      onClose();
    });
  }
  function letWorker() {
    setError(null);
    start(async () => {
      const r = await resetPinAction(person.id);
      if (!r.ok) return setError(r.error);
      onDone(`El PIN anterior de ${person.name} quedó invalidado.`);
      onWorkerCreates();
    });
  }

  return (
    <Dialog title={`Restablecer PIN de ${person.name}`} onClose={onClose}>
      <div className="border-b border-slate-200 px-6 py-4">
        <h2 className="text-lg font-semibold text-slate-900">Restablecer PIN</h2>
        <p className="text-sm text-slate-500">{person.name} · sus marcaciones y fotos no cambian</p>
      </div>
      <div className="space-y-3 p-6">
        {mode === "elegir" ? (
          <>
            <button type="button" disabled={pending} onClick={letWorker} className="btn-secondary w-full !justify-start !rounded-2xl !p-4 text-left">
              <span>
                <span className="block text-[15px] font-semibold text-slate-900">Que el trabajador cree uno nuevo</span>
                <span className="mt-0.5 block text-[13px] font-normal text-slate-500">
                  Invalida el PIN actual ahora mismo y abre la pantalla para que lo cree delante de ti. Tú no lo verás.
                </span>
              </span>
            </button>
            <button type="button" disabled={pending} onClick={() => setMode("admin")} className="btn-secondary w-full !justify-start !rounded-2xl !p-4 text-left">
              <span>
                <span className="block text-[15px] font-semibold text-slate-900">Establecer yo un PIN nuevo</span>
                <span className="mt-0.5 block text-[13px] font-normal text-slate-500">Lo escribes tú y se lo dices al trabajador.</span>
              </span>
            </button>
          </>
        ) : (
          <form
            autoComplete="off"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              saveByAdmin();
            }}
          >
            {(
              [
                ["Nuevo PIN (4 números)", pin, setPin],
                ["Confirmar PIN", confirm, setConfirm],
              ] as const
            ).map(([label, value, set], i) => (
              <label key={label} className="block">
                <span className="label">{label}</span>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus={i === 0}
                  maxLength={4}
                  value={value}
                  onChange={(e) => set(only(e.target.value))}
                  className="input h-12 text-center !text-xl tracking-[0.6em]"
                />
              </label>
            ))}
            <p className="text-[13px] text-slate-500">Al guardar, el PIN anterior deja de funcionar de inmediato.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setMode("elegir")}>
                Atrás
              </button>
              <button type="submit" className="btn-primary" disabled={pending}>
                {pending ? "Guardando…" : "Guardar PIN"}
              </button>
            </div>
          </form>
        )}
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        {mode === "elegir" && (
          <div className="flex justify-end pt-1">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancelar
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
