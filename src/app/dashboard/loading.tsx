/** Mientras carga una sección del panel: bloques que imitan los indicadores y las tarjetas. */
export default function DashboardLoading() {
  return (
    <div role="status" aria-label="Cargando" className="animate-pulse">
      <div className="mb-4 h-8 w-48 rounded-full bg-slate-100" />
      <div className="mb-4 h-11 rounded-[16px] bg-slate-100" />
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div className="col-span-2 h-[86px] rounded-[18px] bg-slate-100 sm:col-span-1" />
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="h-[70px] rounded-[18px] bg-slate-100" />
        ))}
      </div>
      <div className="grid gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-[118px] rounded-[16px] bg-slate-100" />
        ))}
      </div>
      <span className="sr-only">Cargando…</span>
    </div>
  );
}
