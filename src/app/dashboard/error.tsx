"use client";

import { useEffect } from "react";
import { IconAlert } from "@/components/icons";

/** Si una sección del panel falla al cargar: mensaje claro y botón para reintentar. */
export default function DashboardError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="card mx-auto mt-6 flex max-w-md flex-col items-center gap-3 p-6 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-red-100 text-red-700">
        <IconAlert className="h-6 w-6" />
      </span>
      <h2 className="text-lg font-semibold text-slate-900">No se pudo cargar esta sección</h2>
      <p className="text-sm text-slate-600">Revisa la conexión a internet e inténtalo de nuevo. Tus datos no se han modificado.</p>
      <button type="button" onClick={() => retry()} className="btn-primary w-full sm:w-auto">
        Reintentar
      </button>
    </div>
  );
}
