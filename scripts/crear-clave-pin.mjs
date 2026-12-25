#!/usr/bin/env node
// =============================================================================
// Crea la clave secreta del PIN de respaldo (PIN_PEPPER) en .env.local.
// Uso:  npm run crear-clave-pin
// - Si ya existe una clave, NO la cambia (cambiarla invalida los PIN creados).
// - No la muestra en pantalla: la deja copiada en el portapapeles para pegarla en
//   Vercel → Settings → Environment Variables → PIN_PEPPER (Production, tipo Secret).
// =============================================================================
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", ".env.local");
if (!existsSync(file)) {
  console.error("✗ No existe .env.local (ver README).");
  process.exit(1);
}
const text = readFileSync(file, "utf8");
let key = /^PIN_PEPPER=(.+)$/m.exec(text)?.[1].trim();
if (key && key.length >= 32) {
  console.log("✓ Ya había una clave: se conserva la misma.");
} else {
  key = randomBytes(48).toString("base64url");
  const next = /^PIN_PEPPER=.*$/m.test(text) ? text.replace(/^PIN_PEPPER=.*$/m, `PIN_PEPPER=${key}`) : `${text.replace(/\s*$/, "")}\nPIN_PEPPER=${key}\n`;
  writeFileSync(file, next);
  console.log("✓ Clave creada y guardada en .env.local (no se muestra).");
}
const [cmd, args] = process.platform === "win32" ? ["clip", []] : process.platform === "darwin" ? ["pbcopy", []] : ["xclip", ["-selection", "clipboard"]];
const r = spawnSync(cmd, args, { input: key });
console.log(r.status === 0 ? "✓ Copiada al portapapeles: pégala en Vercel como PIN_PEPPER." : "• No se pudo copiar sola: ábrela en .env.local y cópiala a Vercel como PIN_PEPPER.");
