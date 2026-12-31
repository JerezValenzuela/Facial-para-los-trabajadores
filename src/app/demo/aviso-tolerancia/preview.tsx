"use client";

import { useEffect, useState } from "react";
import type { KioskOption } from "@/lib/attendance/events";
import { ChoiceCountdown, OptionButton } from "@/app/marcar/kiosk-client";
import { ToleranceChangeNotice } from "@/app/marcar/tolerance-change-notice";
import { TOLERANCE_NOTICE_SECONDS, type ToleranceNotice } from "@/lib/attendance/tolerance-notice";

/** Mismo orden que el kiosco: primero el aviso (si ese día toca) y después los botones. */
export function TolerancePreview({ notice, options }: { notice: ToleranceNotice | null; options: KioskOption[] }) {
  const suggested = options.find((o) => o.status === "available")?.event ?? null;
  const [showNotice, setShowNotice] = useState(notice !== null);
  useEffect(() => {
    if (!showNotice) return;
    const id = window.setTimeout(() => setShowNotice(false), TOLERANCE_NOTICE_SECONDS * 1000);
    return () => window.clearTimeout(id);
  }, [showNotice]);

  if (notice && showNotice) {
    return (
      <ToleranceChangeNotice
        firstName="Pedro"
        to={notice.to}
        next={notice.next}
        seconds={TOLERANCE_NOTICE_SECONDS}
        isEntry={suggested === "ENTRADA"}
        early={notice.early}
      />
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#f3f2f2] p-8 text-[#201e1d]">
      <div className="flex w-full max-w-2xl flex-col gap-5">
        <h2 className="text-[clamp(28px,min(4vw,6vh),56px)] leading-none font-extrabold! tracking-[-0.03em]">Hola, Pedro.</h2>
        <p className="text-xl font-medium">¿Qué vas a hacer?</p>
        <ChoiceCountdown seconds={15} />
        <div className="grid grid-cols-2 gap-3.5 pr-2 pb-2">
          {options.map((o) => (
            <OptionButton key={o.event} option={o} suggested={o.event === suggested} onChoose={() => undefined} />
          ))}
        </div>
      </div>
    </div>
  );
}
