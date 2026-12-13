/**
 * Modo demostración (datos SIMULADOS, sin base de datos).
 *
 * Solo se activa en desarrollo local o en vistas previas de Vercel. NUNCA en
 * producción: si VERCEL_ENV es "production" está apagado aunque se configure
 * DEMO_MODE. Para probarlo con `next start` local se puede usar DEMO_MODE=1.
 */
export function isDemoEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.VERCEL_ENV === "production") return false;
  if (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development") return true;
  if (env.VERCEL_ENV) return false; // cualquier otro entorno desconocido de Vercel: apagado
  if (env.NODE_ENV === "development" || env.NODE_ENV === "test") return true;
  return env.DEMO_MODE === "1";
}
