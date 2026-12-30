import type { Metadata } from "next";
import { archivo } from "@/app/fonts";
import { ToleranceChangeNotice } from "@/app/marcar/tolerance-change-notice";
import { TOLERANCE_CHANGE, TOLERANCE_NOTICE_SECONDS } from "@/lib/attendance/tolerance-notice";

export const metadata: Metadata = { title: "Aviso de tolerancia" };

/** Vista previa del aviso del kiosco con un nombre de ejemplo (no existe en producción). */
export default function ToleranceNoticeDemoPage() {
  return (
    <div className={archivo.className}>
      <ToleranceChangeNotice
        firstName="Pedro"
        from={TOLERANCE_CHANGE.from}
        to={TOLERANCE_CHANGE.to}
        seconds={TOLERANCE_NOTICE_SECONDS}
        isEntry
      />
    </div>
  );
}
