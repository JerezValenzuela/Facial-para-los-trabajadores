import type { Metadata } from "next";
import Link from "next/link";
import { isDevMode } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { KioskClient } from "./kiosk-client";
import { archivo } from "../fonts";

export const metadata: Metadata = { title: "Marcar asistencia" };

/**
 * Kiosco público de marcación. No requiere login: la identidad la determina
 * el reconocimiento facial y TODA la validación de seguridad ocurre en el servidor.
 * ?sucursal=<código> solo se usa con DEV_MODE=true (en producción manda la IP).
 * Con DEV_MODE=true y sin sucursal elegida, antes de abrir la cámara se pregunta
 * la sucursal: el reconocimiento solo busca entre los empleados de esa sucursal.
 */
export default async function KioskPage(props: PageProps<"/marcar">) {
  const sp = await props.searchParams;
  const branchCode =
    typeof sp.sucursal === "string" && /^[a-z0-9-]{2,32}$/.test(sp.sucursal) ? sp.sucursal : undefined;

  if (isDevMode() && !branchCode) {
    const { data: branches } = await supabaseAdmin()
      .from("branches")
      .select("name, code")
      .eq("active", true)
      .order("name");
    if (branches && branches.length > 0) {
      return (
        <div className={`${archivo.className} flex flex-1 flex-col`}>
          <BranchPicker branches={branches} />
        </div>
      );
    }
  }

  return (
    <div className={`${archivo.className} flex flex-1 flex-col`}>
      <KioskClient branchCode={branchCode} />
    </div>
  );
}

/** Ventana simple: "¿En qué sucursal estás?" con un botón por sucursal (Pucará / Rumicucho). */
function BranchPicker({ branches }: { branches: { name: string; code: string }[] }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#201e1d]/70 p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="branch-title"
    >
      <div className="w-full max-w-xl border-2 border-[#201e1d] bg-[#f3f2f2] text-[#201e1d] shadow-[8px_8px_0_#201e1d]">
        <div className="border-b-2 border-[#201e1d] px-7 py-5">
          <h1 id="branch-title" className="text-[clamp(26px,4vw,34px)] leading-tight font-extrabold tracking-[-0.02em]">
            ¿En qué sucursal estás?
          </h1>
          <p className="mt-1 text-[15px] font-medium text-[#201e1d]/70">Elige tu sucursal para registrar tu marcación.</p>
        </div>
        <div className="grid gap-4 p-7 sm:grid-cols-2">
          {branches.map((b, i) => (
            <Link
              key={b.code}
              href={`/marcar?sucursal=${encodeURIComponent(b.code)}`}
              replace
              className={`flex min-h-28 items-center justify-center px-5 py-6 text-center text-[clamp(24px,3.4vw,30px)] font-extrabold tracking-[-0.01em] text-white transition-transform outline-none hover:brightness-110 focus-visible:ring-4 focus-visible:ring-[#201e1d] active:scale-[0.98] ${
                i % 2 === 0 ? "bg-[#e8590c]" : "bg-[#1747a6]"
              }`}
            >
              {b.name}
            </Link>
          ))}
        </div>
        <div className="border-t-2 border-[#201e1d] px-7 py-4">
          <Link href="/" className="inline-flex min-h-11 items-center text-[15px] font-semibold underline underline-offset-4 hover:text-[#e8590c]">
            ← Volver al inicio
          </Link>
        </div>
      </div>
    </div>
  );
}
