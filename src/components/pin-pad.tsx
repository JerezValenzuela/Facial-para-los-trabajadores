"use client";

import { useEffect, useEffectEvent } from "react";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

const STYLE = {
  /** Kiosco: bordes negros y sombra sólida. */
  kiosco: {
    dot: "h-[clamp(40px,6.4vh,56px)] w-[clamp(40px,6.4vh,56px)] border-2 border-[#201e1d] bg-white shadow-[3px_3px_0_#201e1d]",
    mark: "h-[42%] w-[42%] bg-[#201e1d]",
    key: "min-h-[clamp(46px,7.6vh,68px)] cursor-pointer border-2 border-[#201e1d] bg-white text-[clamp(22px,3.8vh,32px)] font-extrabold text-[#201e1d] shadow-[4px_4px_0_#201e1d] transition-[background-color,translate,box-shadow] duration-100 hover:bg-[#fde7da] active:translate-x-0.5 active:translate-y-0.5 active:shadow-[1px_1px_0_#201e1d] disabled:cursor-not-allowed disabled:opacity-50",
    aux: "!text-[clamp(14px,2.2vh,18px)]",
    grid: "gap-[clamp(8px,1.4vh,12px)]",
  },
  /** Panel: teclas redondeadas en relieve. */
  panel: {
    dot: "h-14 w-14 rounded-2xl border border-slate-200 bg-slate-50 shadow-[inset_0_2px_4px_rgba(95,72,15,0.1)]",
    mark: "h-4 w-4 rounded-full bg-slate-900",
    key: "btn-secondary min-h-16 !rounded-2xl !text-2xl !font-semibold",
    aux: "!text-[15px]",
    grid: "gap-2.5",
  },
} as const;

/**
 * Cuatro casillas (nunca muestran los números) y teclado numérico táctil.
 * También acepta el teclado físico: números, Retroceso, Enter y Escape.
 * El PIN vive solo en la memoria de la pantalla que lo usa.
 */
export function PinPad({
  value,
  onChange,
  onComplete,
  onCancel,
  disabled = false,
  look = "panel",
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Se llama al escribir el cuarto número. */
  onComplete: (value: string) => void;
  onCancel: () => void;
  disabled?: boolean;
  look?: keyof typeof STYLE;
  label: string;
}) {
  const s = STYLE[look];
  function add(digit: string) {
    if (disabled || value.length >= 4) return;
    const next = value + digit;
    onChange(next);
    if (next.length === 4) onComplete(next);
  }
  const erase = () => !disabled && onChange(value.slice(0, -1));

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) add(e.key);
    else if (e.key === "Backspace") erase();
    else if (e.key === "Escape") onCancel();
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  return (
    <div className="flex w-full max-w-[380px] flex-col gap-[clamp(12px,2.2vh,22px)]">
      <div className="flex justify-center gap-3" role="status" aria-label={`${label}: ${value.length} de 4 números escritos`}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`grid place-items-center ${s.dot}`} aria-hidden>
            {i < value.length && <span className={s.mark} />}
          </span>
        ))}
      </div>
      <div className={`grid grid-cols-3 ${s.grid}`}>
        {KEYS.map((k) => (
          <button key={k} type="button" disabled={disabled} onClick={() => add(k)} className={s.key}>
            {k}
          </button>
        ))}
        <button type="button" disabled={disabled || !value} onClick={erase} className={`${s.key} ${s.aux}`}>
          Borrar
        </button>
        <button type="button" disabled={disabled} onClick={() => add("0")} className={s.key}>
          0
        </button>
        <button type="button" onClick={onCancel} className={`${s.key} ${s.aux}`}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
