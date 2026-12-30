"use client";

import { useEffect, useState } from "react";

/**
 * Pantalla completa "la tolerancia cambia de 5 a 3 minutos". Sale unos segundos
 * después de reconocer al empleado y antes de las opciones (el paso a las opciones
 * lo hace el temporizador del kiosco).
 */
export function ToleranceChangeNotice({
  firstName,
  from,
  to,
  seconds,
}: {
  firstName: string;
  from: number;
  to: number;
  seconds: number;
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
      <p className="text-[clamp(22px,4vh,34px)] font-semibold text-white/90">Hola, {firstName}</p>
      <h1 className="mt-2 max-w-6xl text-[clamp(30px,min(5vw,8vh),60px)] leading-tight font-black! tracking-tight">
        La tolerancia de entrada cambió
      </h1>

      <div className="mt-[clamp(18px,4vh,40px)] flex items-center justify-center gap-[clamp(14px,3vw,36px)]">
        <div className="border-2 border-[#201e1d] bg-[#f3f2f2] px-[clamp(18px,3vw,40px)] py-[clamp(10px,2vh,20px)] text-[#201e1d]/60">
          <p className="text-[clamp(14px,2vh,18px)] font-bold uppercase">Antes</p>
          <p className="text-[clamp(44px,10vh,88px)] leading-none font-black tabular-nums line-through">{from}</p>
          <p className="text-[clamp(16px,2.6vh,24px)] font-bold">minutos</p>
        </div>
        <p className="text-[clamp(36px,8vh,72px)] font-black" aria-hidden>
          →
        </p>
        <div className="border-2 border-[#201e1d] bg-[#e8590c] px-[clamp(26px,4vw,56px)] py-[clamp(14px,3vh,28px)] text-white shadow-[8px_8px_0_#201e1d]">
          <p className="text-[clamp(14px,2vh,18px)] font-bold uppercase">Ahora</p>
          <p className="text-[clamp(64px,15vh,132px)] leading-none font-black tabular-nums">{to}</p>
          <p className="text-[clamp(18px,3vh,28px)] font-extrabold">minutos</p>
        </div>
      </div>

      <p className="mt-[clamp(18px,4vh,40px)] max-w-3xl text-[clamp(18px,3.2vh,28px)] leading-snug font-medium">
        Desde el <b>1 de enero de 2027</b> tienes <b>{to} minutos</b> después de tu hora de entrada. Pasado ese tiempo cuenta
        como atraso.
      </p>
      <p className="mt-[clamp(16px,3.5vh,36px)] border-2 border-[#201e1d] bg-white px-6 py-2 text-xl font-extrabold text-[#201e1d] tabular-nums shadow-[6px_6px_0_#201e1d]">
        Continuar en {left}…
      </p>
    </div>
  );
}
