import Link from "next/link";
import { logoutAction } from "@/app/login/actions";
import { IconLogout } from "@/components/icons";
import { DashboardNav } from "./nav";

/** Barra superior del panel (escritorio y teléfono). */
export function TopBar({ userName, email }: { userName: string; email: string }) {
  return (
    <header className="jc-topbar sticky top-3 z-[5] flex justify-center print:hidden">
      <div className="jc-nav flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-[28px] p-1.5 max-md:w-full max-md:flex-nowrap max-md:justify-between xl:rounded-full">
        <Link href="/dashboard" className="flex items-center gap-2 pr-3 pl-1">
          <span className="jc-nav-logo grid h-[30px] w-[30px] place-items-center rounded-full border border-[#8fe0b0] font-semibold text-[#cdf3dc] shadow-[0_0_16px_rgba(143,224,176,0.35)]">
            J
          </span>
          <span className="flex flex-col leading-[1.15]">
            <span className="jc-nav-brand text-[13px] font-medium">JerezCons</span>
            <span className="jc-nav-sub text-[10.5px] text-[#e9efe9]/60">Asistencia</span>
          </span>
        </Link>
        <span className="jc-nav-sep hidden h-[22px] w-px bg-[#dcf0e4]/15 md:block" aria-hidden="true" />
        <div className="hidden md:block">
          <DashboardNav />
        </div>
        <span className="jc-nav-sep hidden h-[22px] w-px bg-[#dcf0e4]/15 md:block" aria-hidden="true" />
        <div className="flex items-center gap-2 pr-1 pl-2">
          <span
            className="jc-nav-avatar grid h-7 w-7 place-items-center rounded-full bg-[#dcf0e4]/12 text-xs font-medium"
            aria-hidden="true"
          >
            {userName.charAt(0).toUpperCase()}
          </span>
          <span className="jc-nav-user max-w-28 truncate text-[12.5px] sm:max-w-40" title={email}>
            {userName}
          </span>
          <form action={logoutAction}>
            <button
              className="jc-nav-logout grid h-11 w-11 place-items-center rounded-full border md:h-8 md:w-8 border-[#dcf0e4]/16 text-[#e9efe9] hover:bg-[#ff8a80]/14 hover:text-[#ffb3ab]"
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
            >
              <IconLogout className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}
