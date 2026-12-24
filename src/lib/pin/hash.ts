import "server-only";
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { serverEnv } from "@/lib/env";

/**
 * PIN de respaldo (4 dígitos). NUNCA se guarda ni se registra el PIN.
 *
 * Un PIN de 4 dígitos solo tiene 10.000 combinaciones: cualquier hash se adivina en
 * segundos si alguien roba la base. Por eso hay dos capas:
 *  1. HMAC con PIN_PEPPER, una clave que vive solo en el servidor web (no en la base).
 *     Sin ella, los hashes robados no sirven para nada.
 *  2. scrypt con sal individual, para que dos PIN iguales no se noten y cada prueba cueste.
 * El identificador del trabajador entra en el HMAC: copiar el hash de otro no funciona.
 */
export const PIN_RE = /^[0-9]{4}$/;

const N = 16384;
const R = 8;
const P = 1;
const KEY_LEN = 32;

/** ¿Está configurada la clave del PIN en el servidor? Sin ella, el PIN queda apagado. */
export function pinAvailable(): boolean {
  return Boolean(serverEnv().PIN_PEPPER);
}

function peppered(employeeId: string, pin: string): Buffer {
  const pepper = serverEnv().PIN_PEPPER;
  if (!pepper) throw new Error("PIN_PEPPER no configurado");
  return createHmac("sha256", pepper).update(`v1:${employeeId}:${pin}`).digest();
}

function derive(key: Buffer, salt: Buffer, len: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(key, salt, len, opts, (err, out) => (err ? reject(err) : resolve(out))));
}

/** Formato: scrypt$v1$N$r$p$sal$hash (base64url). */
export async function hashPin(employeeId: string, pin: string): Promise<string> {
  if (!PIN_RE.test(pin)) throw new Error("PIN con formato inválido");
  const salt = randomBytes(16);
  const out = await derive(peppered(employeeId, pin), salt, KEY_LEN, { N, r: R, p: P });
  return ["scrypt", "v1", N, R, P, salt.toString("base64url"), out.toString("base64url")].join("$");
}

/** Comparación en tiempo constante. Un hash con formato extraño nunca coincide. */
export async function verifyPin(employeeId: string, pin: string, stored: string): Promise<boolean> {
  const [algo, version, n, r, p, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || version !== "v1" || !salt || !hash || !PIN_RE.test(pin)) return false;
  const expected = Buffer.from(hash, "base64url");
  if (expected.length !== KEY_LEN) return false;
  const out = await derive(peppered(employeeId, pin), Buffer.from(salt, "base64url"), KEY_LEN, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(out, expected);
}

/**
 * De quién es el PIN, entre estas personas. Comprueba SIEMPRE todas (mismo tiempo haya o
 * no coincidencia). Si dos personas tuvieran el mismo PIN (posible tras un cambio de
 * sucursal), no se adivina: se trata como "nadie".
 */
export async function findPinOwner<T extends { employee_id: string; pin_hash: string }>(rows: T[], pin: string): Promise<T | null> {
  const ok = await Promise.all(rows.map((r) => verifyPin(r.employee_id, pin, r.pin_hash)));
  const matches = rows.filter((_, i) => ok[i]);
  return matches.length === 1 ? matches[0] : null;
}

/** Autorización de un solo uso para crear el PIN: en la base solo se guarda su SHA-256. */
export function newSetupToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString("base64url");
  return { token, hash: setupTokenHash(token) };
}
export function setupTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
