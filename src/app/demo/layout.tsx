import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { inter } from "@/app/fonts";
import { AuroraBackground } from "@/app/dashboard/aurora";
import { isDemoEnabled } from "@/lib/demo/enabled";

export const metadata: Metadata = {
  title: { default: "Demostración", template: "%s · Demostración · JerezCons Asistencia" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { viewportFit: "cover" };
export const dynamic = "force-dynamic";

const links = [
  { href: "/demo", label: "Asistencia" },
  { href: "/demo/calendario", label: "Calendario laboral" },
];

/**
 * Modo demostración: mismas pantallas del panel con datos SIMULADOS y sin base de datos.
 * En producción esta ruta no existe (404).
 */
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  if (!isDemoEnabled()) notFound();
  return (
    <div className={`jc-dash flex min-h-full flex-1 flex-col ${inter.className}`}>
      <AuroraBackground />
      <div className="jc-shell relative z-[1] flex flex-1 flex-col gap-4 px-4 pt-4 pb-10 sm:px-6">
        <header className="jc-topbar sticky top-3 z-[5] flex justify-center">
          <div className="jc-nav flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-[28px] p-1.5 max-md:w-full xl:rounded-full">
            <span className="flex items-center gap-2 pr-3 pl-1">
              <span className="grid h-[30px] w-[30px] place-items-center rounded-full border border-[#8fe0b0] font-semibold text-[#cdf3dc]">J</span>
              <span className="flex flex-col leading-[1.15]">
                <span className="text-[13px] font-medium">JerezCons</span>
                <span className="text-[10.5px] text-[#e9efe9]/60">Demostración</span>
              </span>
            </span>
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="flex h-[34px] items-center rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap text-[#e9efe9]/80 hover:bg-[#dcf0e4]/[0.06] hover:text-[#e9efe9]">
                {l.label}
              </Link>
            ))}
          </div>
        </header>
        <div className="flex justify-center">
          <div role="status" className="jc-pill-alert max-w-full rounded-[22px] border border-[#f5c46b]/45 bg-[#5a4210]/45 px-4 py-1.5 text-center text-xs font-medium text-[#f8d48e] sm:rounded-full">
            MODO DEMOSTRACIÓN · Datos simulados: personas y marcaciones ficticias. No se lee ni se modifica la base de datos real.
          </div>
        </div>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
