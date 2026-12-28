import type { LocationIssue } from "./location";

/** Aviso de la pantalla de inicio: pide activar la ubicación de la computadora. */
export function LocationNotice({ issue, onRequest }: { issue: NonNullable<LocationIssue>; onRequest: () => void }) {
  const steps: string[] =
    issue === "denegada"
      ? [
          "Haz clic en el ícono que está a la izquierda de la dirección de la página (arriba).",
          "En «Ubicación», elige «Permitir».",
          "Recarga la página con la tecla F5.",
        ]
      : issue === "no_disponible" || issue === "tiempo"
        ? [
            "En Windows abre Configuración, Privacidad y seguridad, Ubicación.",
            "Activa «Servicios de ubicación» y el acceso para las aplicaciones de escritorio.",
            "Vuelve aquí y presiona «Reintentar».",
          ]
        : issue === "sin_soporte"
          ? ["Abre esta página en Google Chrome actualizado."]
          : ["Presiona «Activar ubicación».", "Cuando el navegador pregunte, elige «Permitir mientras visitas el sitio»."];

  return (
    <div role="alert" className="border-2 border-[#201e1d] bg-[#fde7da] p-5 shadow-[6px_6px_0_#201e1d]">
      <h2 className="text-[clamp(20px,2.2vw,26px)] leading-tight font-extrabold tracking-[-0.02em]">
        Activa la ubicación para seguir usando la aplicación
      </h2>
      <ol className="mt-3 list-decimal pl-5 text-base leading-snug">
        {steps.map((step) => (
          <li key={step} className="mt-1">
            {step}
          </li>
        ))}
      </ol>
      {issue !== "sin_soporte" && (
        <button
          type="button"
          onClick={issue === "denegada" ? () => window.location.reload() : onRequest}
          className="mt-4 cursor-pointer border-2 border-[#201e1d] bg-[#1747a6] px-5 py-3 text-base font-extrabold text-white shadow-[4px_4px_0_#201e1d] active:translate-x-0.5 active:translate-y-0.5"
        >
          {issue === "denegada" ? "Ya la permití, recargar" : issue === "buscando" ? "Activar ubicación" : "Reintentar"}
        </button>
      )}
    </div>
  );
}
