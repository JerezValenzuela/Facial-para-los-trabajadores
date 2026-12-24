/**
 * Traduce errores de Postgres/PostgREST a mensajes en español SIN filtrar
 * detalles internos (nombres de tablas, SQL, etc.).
 */
const KNOWN: Record<string, string> = {
  SIN_CONSENTIMIENTO: "El empleado no tiene un consentimiento informado vigente.",
  CARA_DUPLICADA: "Este rostro es demasiado parecido al de otro empleado registrado.",
  MUESTRAS_INVALIDAS: "Se necesitan entre 3 y 5 muestras faciales.",
  DATOS_INVALIDOS: "Los datos enviados no son válidos.",
  NO_AUTORIZADO: "No tienes permisos para esta acción.",
  EMPLEADO_NO_EXISTE: "El empleado no existe.",
  EMPLEADO_INACTIVO: "El empleado está desactivado.",
  JORNADA_COMPLETA: "Ya registraste todas las marcaciones de hoy.",
  FUERA_DE_ORDEN: "Esa marcación no está permitida ahora. Sigue el orden: Entrar → Salir a almuerzo → Regresar de almuerzo → Salir.",
  COOLDOWN: "Acabas de marcar. Espera un momento antes de volver a intentarlo.",
  TICKET_INVALIDO: "La verificación no es válida. Vuelve a intentarlo.",
  TICKET_USADO: "Esta verificación ya fue utilizada.",
  TICKET_EXPIRADO: "La verificación caducó. Vuelve a intentarlo.",
  TICKET_IP: "La verificación no corresponde a este equipo.",
  SUCURSAL_CERRADA: "Hoy la sucursal está cerrada según el calendario laboral. Si debes trabajar, avisa al administrador.",
  SUCURSAL_NO_AUTORIZADA: "Hoy no tienes una jornada autorizada en esta sucursal. Avisa al administrador.",
  // PIN de respaldo
  PIN_SESION_INVALIDA: "La confirmación ya no es válida. Vuelve a mirar a la cámara.",
  PIN_SESION_VENCIDA: "Se acabó el tiempo. Vuelve a mirar a la cámara.",
  PIN_BLOQUEADO: "Demasiados intentos. El PIN queda en pausa 5 minutos. Puedes volver a intentar con tu rostro o avisar al administrador.",
  PIN_NO_DISPONIBLE: "El PIN no está disponible. Vuelve a mirar a la cámara o avisa al administrador.",
  PIN_DESHABILITADO: "Primero activa el PIN de este trabajador.",
  PIN_YA_CONFIGURADO: "Este trabajador ya tiene un PIN. Para cambiarlo usa «Restablecer PIN».",
  PIN_AUTORIZACION_INVALIDA: "La autorización para crear el PIN venció o ya se usó. Vuelve a abrirla desde el panel.",
  PIN_CONCURRENTE: "Se estaba guardando otro PIN al mismo tiempo. Intenta de nuevo.",
  FOTO_REQUERIDA: "Falta la foto de respaldo. Vuelve a intentarlo.",
  FOTO_REPETIDA: "La foto debe tomarse en este momento. Vuelve a intentarlo.",
  PERMISO_YA_REGISTRADO: "Ya registraste un permiso hoy. Si necesitas cambiarlo, avisa al administrador.",
};

export type PgLikeError = { code?: string; message?: string; details?: string | null } | null | undefined;

/** Código de negocio (p. ej. "COOLDOWN") si el error proviene de un RAISE de nuestras funciones. */
export function businessCode(err: PgLikeError): string | null {
  if (!err?.message) return null;
  const msg = err.message.trim();
  return msg in KNOWN ? msg : null;
}

export function friendlyDbError(err: PgLikeError, fallback = "No se pudo completar la operación."): string {
  if (!err) return fallback;
  const code = businessCode(err);
  if (code === "CARA_DUPLICADA" && err.details) {
    return `Este rostro es demasiado parecido al de ${err.details}. Verifica que no esté ya registrado.`;
  }
  if (code) return KNOWN[code];
  switch (err.code) {
    case "23505":
      return "Ya existe un registro con esos datos (valor duplicado).";
    case "23503":
      return "No se puede completar: hay registros relacionados.";
    case "23514":
      return "Algún valor está fuera del rango permitido.";
    case "22P02":
      return "Formato de dato inválido.";
    case "42501":
      return "No tienes permisos para esta acción.";
    default:
      return fallback;
  }
}
