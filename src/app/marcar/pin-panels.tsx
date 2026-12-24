"use client";

import { PinPad } from "@/components/pin-pad";

const FOCUS = "focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-[#201e1d] focus-visible:outline-solid";
const LINK = `self-start text-[15px] font-semibold text-[#55504d] underline underline-offset-[3px] hover:text-[#e8590c] ${FOCUS}`;

/** «Confirma tu identidad»: aparece solo cuando el rostro no basta. No muestra nombres. */
export function PinPanel({
  digits,
  sending,
  error,
  onDigits,
  onSubmit,
  onCancel,
  onRetryFace,
}: {
  digits: string;
  sending: boolean;
  error: string | null;
  onDigits: (value: string) => void;
  onSubmit: (pin: string) => void;
  onCancel: () => void;
  onRetryFace: () => void;
}) {
  return (
    <div className="flex flex-col gap-[clamp(10px,2vh,20px)]">
      <div className="flex flex-col gap-2">
        <h2 className="text-[clamp(26px,min(3.4vw,5.4vh),46px)] leading-none font-extrabold tracking-[-0.03em]">Confirma tu identidad</h2>
        <p className="max-w-[460px] text-[clamp(15px,2.2vh,18px)] leading-snug">
          No hemos podido identificarte con suficiente precisión. Introduce tu PIN personal de cuatro dígitos.
        </p>
      </div>
      <PinPad look="kiosco" label="PIN" value={digits} disabled={sending} onChange={onDigits} onComplete={onSubmit} onCancel={onCancel} />
      <p
        role={error ? "alert" : undefined}
        aria-live="polite"
        className={`min-h-6 max-w-[380px] text-[15px] leading-snug font-bold ${error ? "text-[#c42810]" : "text-[#1747a6]"}`}
      >
        {sending ? "Comprobando…" : (error ?? "📷 Al confirmar se tomará una foto tuya como respaldo.")}
      </p>
      <button type="button" onClick={onRetryFace} className={LINK}>
        Volver a intentar reconocimiento facial
      </button>
    </div>
  );
}

/** Foto obligatoria después del PIN correcto. */
export function PinPhotoPanel({ error, onRetry, onCancel }: { error: string | null; onRetry: () => void; onCancel: () => void }) {
  if (!error) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-[13px] font-bold tracking-[0.12em] text-[#1f9d55] uppercase">PIN correcto</p>
        <h2 className="text-[clamp(30px,min(4vw,7vh),56px)] leading-none font-extrabold tracking-[-0.03em] text-balance">Mira a la cámara</h2>
        <p className="max-w-[420px] text-lg leading-[1.45] text-pretty">Estamos tomando tu foto de respaldo. Quédate quieto, solo tú frente a la cámara.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-[clamp(26px,min(3.4vw,5.5vh),44px)] leading-tight font-extrabold tracking-[-0.02em]">Falta tu foto</h2>
      <p role="alert" className="max-w-xl border-2 border-[#201e1d] bg-white px-4 py-3 text-lg leading-snug font-bold shadow-[4px_4px_0_#201e1d]">
        {error}
      </p>
      <button
        type="button"
        onClick={onRetry}
        autoFocus
        className={`mr-2 max-w-md cursor-pointer border-2 border-[#201e1d] bg-[#e8590c] px-6 py-[clamp(12px,2.2vh,20px)] text-[clamp(20px,3vh,26px)] font-extrabold text-white shadow-[6px_6px_0_#201e1d] hover:bg-[#d24f08] active:translate-x-1 active:translate-y-1 active:shadow-[2px_2px_0_#201e1d] ${FOCUS}`}
      >
        Tomar la foto otra vez
      </button>
      <button type="button" onClick={onCancel} className={LINK}>
        Cancelar
      </button>
    </div>
  );
}
