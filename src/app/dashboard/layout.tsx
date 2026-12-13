import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAdminCheck } from "@/lib/auth";
import { isDevMode, isUnsafeProductionDevMode } from "@/lib/env";
import { logoutAction } from "@/app/login/actions";
import { inter } from "@/app/fonts";
import { IconLogout } from "@/components/icons";
import { AuroraBackground } from "./aurora";
import { DashboardNav, MobileNav } from "./nav";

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
        <header className="jc-topbar sticky top-3 z-[5] flex justify-center print:hidden">
          <div className="jc-nav flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-[28px] p-1.5 max-md:w-full max-md:flex-nowrap max-md:justify-between xl:rounded-full">
            <Link href="/dashboard" className="jc-brandbox flex items-center gap-2 pr-3 pl-1">
              <span className="jc-logo grid h-[30px] w-[30px] place-items-center rounded-full font-semibold">
                J
              </span>
              <span className="flex flex-col leading-[1.15]">
                <span className="jc-brand text-[13px] font-medium">JerezCons</span>
                <span className="jc-sub text-[10.5px]">Asistencia</span>
              </span>
            </Link>
            <span className="jc-sep hidden h-[22px] w-px md:block" aria-hidden="true" />
            <div className="jc-navbox hidden md:block">
              <DashboardNav />
            </div>
            <span className="jc-sep hidden h-[22px] w-px md:block" aria-hidden="true" />
            <div className="jc-userbox flex items-center gap-2 pr-1 pl-2">
              <span
                className="jc-avatar grid h-7 w-7 place-items-center rounded-full text-xs font-medium"
                aria-hidden="true"
              >
                {userName.charAt(0).toUpperCase()}
              </span>
              <span className="jc-user max-w-28 truncate text-[12.5px] sm:max-w-40" title={session.email}>
                {userName}
              </span>
              <form action={logoutAction}>
                <button
                  className="jc-logout grid h-11 w-11 place-items-center rounded-full border md:h-8 md:w-8"
                  aria-label="Cerrar sesión"
                  title="Cerrar sesión"
                >
                  <IconLogout className="h-4 w-4" />
                </button>
              </form>
            </div>
          </div>
        </header>

        {unsafeProd && (
          <div className="flex justify-center print:hidden">
            <div
              role="alert"
              className="jc-pill-alert jc-alert-danger max-w-full rounded-[22px] border px-4 py-2 text-center text-xs sm:rounded-full"
            >
              <b className="font-semibold">⚠️ PELIGRO: DEV_MODE=true en PRODUCCIÓN.</b> La restricción por IP está DESACTIVADA y cualquier
              equipo puede marcar asistencia. Pon DEV_MODE=false en Vercel y vuelve a desplegar.
            </div>
          </div>
        )}
        {!unsafeProd && devMode && (
          <div className="flex justify-center print:hidden">
            <div className="jc-pill-alert jc-alert-warn max-w-full rounded-[22px] border px-4 py-1.5 text-center text-xs font-medium sm:rounded-full">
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
