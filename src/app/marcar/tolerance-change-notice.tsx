"use client";

import { useEffect, useState } from "react";

/**
 * Pantalla completa "hoy tienes 7 minutos de tolerancia; desde el 4 de enero, 3". Sale unos segundos
 * después de reconocer al empleado y antes de las opciones (el paso a las opciones
 * lo hace el temporizador del kiosco).
 */
export function ToleranceChangeNotice({
  firstName,
  to,
  next,
  seconds,
  isEntry,
  early = false,
}: {
  firstName: string;
  /** Minutos que valen hoy (1, 2 y 3 de enero). */
  to: number;
  /** Minutos desde el 4 de enero. */
  next: number;
  seconds: number;
  /** Le toca marcar la entrada (si no, el contador dice solo "Podrás marcar en"). */
  isEntry: boolean;
  /** Aviso previo (31 de diciembre): esos minutos aún no valen hoy. */
  early?: boolean;
}) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const start = performance.now();
    const id = window.setInterval(() => {
      setLeft(Math.max(1, seconds - Math.floor((performance.now() - start) / 1000)));
    }, 200);
    return () => window.clearInterval(id);
  }, [seconds]);

  return (
    <div
      role="alert"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto bg-[#1747a6] px-6 py-6 text-center text-white"
    >
      <p className="text-[clamp(20px,3.6vh,32px)] font-semibold text-white/90">Hola, {firstName}</p>
      <h1 className="mt-1 max-w-6xl text-[clamp(28px,min(5vw,7vh),56px)] leading-tight font-black! tracking-tight">
        {early ? `El 1, 2 y 3 de enero tendrás ${to} minutos` : `Hoy tienes ${to} minutos de tolerancia`}
      </h1>

      <div className="mt-[clamp(12px,2.6vh,28px)] flex items-center justify-center gap-[clamp(14px,2.4vw,30px)]">
        <div className="border-2 border-[#201e1d] bg-[#e8590c] px-[clamp(22px,3vw,42px)] py-[clamp(10px,1.8vh,18px)] text-white shadow-[6px_6px_0_#201e1d]">
          <p className="text-[clamp(13px,1.8vh,16px)] font-bold uppercase">1, 2 y 3 de enero</p>
          <p className="text-[clamp(44px,9.5vh,84px)] leading-none font-black tabular-nums">{to}</p>
          <p className="text-[clamp(16px,2.4vh,22px)] font-extrabold">minutos</p>
        </div>
        <p className="text-[clamp(30px,6vh,56px)] font-black" aria-hidden>
          →
        </p>
        <div className="border-2 border-[#201e1d] bg-[#f3f2f2] px-[clamp(16px,2.4vw,32px)] py-[clamp(8px,1.4vh,14px)] text-[#201e1d]">
          <p className="text-[clamp(13px,1.8vh,16px)] font-bold uppercase">Desde el 4 de enero</p>
          <p className="text-[clamp(34px,7vh,60px)] leading-none font-black tabular-nums">{next}</p>
          <p className="text-[clamp(15px,2.2vh,20px)] font-bold">minutos</p>
        </div>
      </div>

      <p className="mt-[clamp(12px,2.6vh,28px)] max-w-3xl text-[clamp(17px,2.8vh,24px)] leading-snug font-medium">
        {early ? "Esos días podrás marcar tu entrada hasta" : "Puedes llegar máximo"} <b>{to} minutos</b> después de tu hora. Pasado ese tiempo cuenta como atraso.
      </p>

      <div className="mt-[clamp(14px,3vh,32px)] flex items-center gap-[clamp(16px,2.4vw,32px)] border-2 border-[#201e1d] bg-white px-[clamp(20px,3vw,44px)] py-[clamp(8px,1.6vh,16px)] text-[#201e1d] shadow-[8px_8px_0_#201e1d]">
        <p className="max-w-[9em] text-left text-[clamp(20px,3.6vh,32px)] leading-tight font-extrabold">
          {isEntry ? "Podrás marcar tu entrada en" : "Podrás marcar en"}
        </p>
        <p className="min-w-[0.7em] text-[clamp(84px,20vh,176px)] leading-none font-black tabular-nums">{left}</p>
        <p className="text-[clamp(20px,3.6vh,32px)] font-extrabold">{left === 1 ? "segundo" : "segundos"}</p>
      </div>
    </div>
  );
}
