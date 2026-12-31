import type { Metadata } from "next";
import { archivo } from "@/app/fonts";
import { kioskOptions } from "@/lib/attendance/events";
import { toleranceNoticeFor } from "@/lib/attendance/tolerance-notice";
import { TolerancePreview } from "./preview";

export const metadata: Metadata = { title: "Aviso de tolerancia" };

/**
 * Vista previa con un nombre de ejemplo (no existe en producción). ?dia=2027-01-04
 * muestra lo que toca ese día: con aviso del 1 al 3 de enero, sin aviso desde el 4.
 */
export default async function ToleranceNoticeDemoPage(props: PageProps<"/demo/aviso-tolerancia">) {
  const { dia } = await props.searchParams;
  const day = typeof dia === "string" ? dia : "2027-01-01";
  return (
    <div className={archivo.className}>
      <TolerancePreview notice={toleranceNoticeFor(day)} options={kioskOptions([])} />
    </div>
  );
}
