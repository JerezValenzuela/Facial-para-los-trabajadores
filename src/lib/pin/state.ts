/** Estados del PIN en el panel (sin dependencias de servidor: lo usa también el navegador). */
export type PinState = "configurado" | "pendiente" | "deshabilitado" | "bloqueado";

export const PIN_STATE: Record<PinState, { label: string; dot: string; tone: "green" | "yellow" | "gray" | "red" }> = {
  configurado: { label: "PIN habilitado y configurado", dot: "bg-emerald-500", tone: "green" },
  pendiente: { label: "PIN habilitado, pendiente de creación", dot: "bg-amber-500", tone: "yellow" },
  deshabilitado: { label: "PIN deshabilitado", dot: "bg-slate-300", tone: "gray" },
  bloqueado: { label: "PIN temporalmente bloqueado", dot: "bg-red-600", tone: "red" },
};

export const METHOD_LABEL: Record<string, string> = {
  facial: "Reconocimiento facial",
  pin_foto: "PIN de respaldo con fotografía",
};
/** Las marcaciones anteriores a esta función no guardaban el método: no se inventa. */
export const METHOD_UNKNOWN = "Sin dato (marcación anterior a esta función)";

export const REASON_LABEL_ID: Record<string, string> = {
  coincidencia_ambigua: "Coincidencia facial ambigua",
};
