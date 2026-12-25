import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminSession } from "@/lib/auth";
import { pinAvailable } from "@/lib/pin/hash";
import { loadIdentityOverview, loadRecentPinMarks } from "@/lib/pin/overview";
import { Notice, PageHeader } from "@/components/ui";
import { IdentitySettings } from "./identity-settings";

export const metadata: Metadata = { title: "Configuración de asistencia" };

/** Cómo se identifica cada trabajador al marcar: rostro y, si se activa, PIN de respaldo con foto. */
export default async function AttendanceIdentityPage() {
  await requireAdminSession();
  const [workers, marks] = await Promise.all([loadIdentityOverview(), loadRecentPinMarks()]);
  const pinReady = pinAvailable();

  return (
    <>
      <PageHeader
        title="Configuración de asistencia"
        description="El rostro es siempre el método principal. El PIN de respaldo solo se pide cuando la cámara confunde a dos personas parecidas, y siempre toma una foto como evidencia."
      />
      {!workers ? (
        <Notice tone="warning" title="Falta actualizar la base de datos">
          Esta sección funcionará cuando se aplique la migración del PIN de respaldo. La marcación con el rostro no se ve afectada.
        </Notice>
      ) : (
        <>
          {!pinReady && (
            <div className="mb-4">
              <Notice tone="warning" title="Falta la clave del PIN en el servidor">
                Agrega la variable PIN_PEPPER en Vercel y vuelve a desplegar para poder activar el PIN. El reconocimiento facial funciona normalmente.
              </Notice>
            </div>
          )}
          <IdentitySettings workers={workers} pinReady={pinReady} />

          <section className="mt-6" aria-labelledby="pin-marks">
            <h2 id="pin-marks" className="mb-2 px-1 text-lg font-semibold text-slate-900">
              Últimas marcaciones con PIN
            </h2>
            {marks.length === 0 ? (
              <p className="px-1 text-sm text-slate-500">Todavía no hay ninguna. Aquí aparecerán con su fotografía de respaldo.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {marks.map(({ sceneUrl, photoUrl, ...m }) => (
                  <li key={m.id} className="card overflow-hidden">
                    <Link href={`/dashboard/asistencia/${m.employeeId}/${m.workDate}`} className="flex items-stretch">
                      <span className="block h-28 w-36 shrink-0 bg-slate-100">
                        {sceneUrl || photoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={sceneUrl ?? photoUrl ?? undefined} alt={`Foto de respaldo de ${m.name}`} className="h-full w-full object-cover" />
                        ) : (
                          <span className="grid h-full place-items-center px-2 text-center text-xs text-slate-500">Foto eliminada por antigüedad</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1 space-y-0.5 p-3 text-[13px]">
                        <span className="block truncate text-[15px] font-semibold text-slate-900">{m.name}</span>
                        <span className="block text-slate-700">{m.event}</span>
                        <span className="block text-slate-500">{m.when}</span>
                        <span className="block text-slate-500">{m.branchName}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}
