import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";
import { getAdminCheck } from "@/lib/auth";
import { isDevMode, isUnsafeProductionDevMode } from "@/lib/env";
import { logoutAction } from "@/app/login/actions";
import { inter } from "@/app/fonts";
import { AuroraBackground } from "./aurora";
import { MobileNav } from "./nav";
import { TopBar } from "./top-bar";

export const metadata: Metadata = { title: { default: "Dashboard", template: "%s · JerezCons Asistencia" } };

// En el iPhone el panel usa toda la pantalla y respeta la muesca y la barra de inicio (env(safe-area-inset-*)).
export const viewport: Viewport = { viewportFit: "cover" };

export default async function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  const check = await getAdminCheck();
  if (check.status === "anonymous") redirect("/login");

  if (check.status === "forbidden") {
    return (
      <div className={`jc-dash flex flex-1 ${inter.className}`}>
        <AuroraBackground />
        <main className="relative z-[1] flex flex-1 items-center justify-center p-6">
          <div className="card max-w-md p-6 text-center">
            <h1 className="text-lg font-semibold text-slate-900">Acceso denegado</h1>
            <p className="mt-2 text-sm text-slate-600">
              La cuenta {check.email ?? ""} no tiene permisos de administrador.
            </p>
            <form action={logoutAction} className="mt-4">
              <button className="btn-secondary">Cerrar sesión</button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  const { session } = check;
  const unsafeProd = isUnsafeProductionDevMode();
  const devMode = isDevMode();
  const userName = session.fullName ?? session.email;

  return (
    <div className={`jc-dash flex min-h-full flex-1 flex-col ${inter.className}`}>
      <AuroraBackground />

      <div className="jc-shell relative z-[1] flex flex-1 flex-col gap-4 px-4 pt-4 pb-10 sm:px-6 print:p-0">
        <TopBar userName={userName} email={session.email} />

        {unsafeProd && (
          <div className="flex justify-center print:hidden">
            <div
              role="alert"
              className="jc-pill-alert max-w-full rounded-[22px] border border-[#ff8a80]/45 bg-[#781814]/50 px-4 py-2 text-center text-xs text-[#ffd2cc] sm:rounded-full"
            >
              <b className="font-semibold">⚠️ PELIGRO: DEV_MODE=true en PRODUCCIÓN.</b> La restricción por IP está DESACTIVADA y cualquier
              equipo puede marcar asistencia. Pon DEV_MODE=false en Vercel y vuelve a desplegar.
            </div>
          </div>
        )}
        {!unsafeProd && devMode && (
          <div className="flex justify-center print:hidden">
            <div className="jc-pill-alert max-w-full rounded-[22px] border border-[#f5c46b]/45 bg-[#5a4210]/45 px-4 py-1.5 text-center text-xs font-medium text-[#f8d48e] sm:rounded-full">
              Modo desarrollo (DEV_MODE=true): la restricción por IP de sucursal está desactivada.
            </div>
          </div>
        )}

        <main className="min-w-0 flex-1 print:p-0">{children}</main>
      </div>
      <MobileNav />
    </div>
  );
}
