#!/usr/bin/env node
// =============================================================================
// Respaldo LOCAL de la base y las fotos de JerezCons Asistencia (SOLO LECTURA).
// Uso:  node scripts/respaldo-local.mjs "<carpeta destino FUERA del repositorio>"
// - Lee las llaves desde .env.local y nunca las imprime.
// - Solo hace lecturas (GET y listados): no modifica nada en Supabase.
// - Guarda un JSON por tabla, las fotos del bucket privado y un manifiesto con
//   conteos y sumas SHA-256.
// OJO: el resultado contiene datos personales y biométricos. Guárdalo en un lugar
// privado, no lo subas a internet y bórralo cuando ya no haga falta.
// =============================================================================
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dest = process.argv[2] ? resolve(process.argv[2]) : null;
if (!dest) {
  console.error("✗ Indica la carpeta destino (fuera del repositorio).");
  process.exit(1);
}
if (!relative(root, dest).startsWith("..")) {
  console.error("✗ La carpeta destino no puede estar dentro del repositorio.");
  process.exit(1);
}
const env = Object.fromEntries(
  readFileSync(join(root, ".env.local"), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.trim().startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SECRET_KEY;
const headers = { apikey: key, Authorization: `Bearer ${key}` };

/** Tabla → columna(s) de orden estable para paginar. */
const TABLES = {
  admin_users: "user_id", branches: "id", branch_ips: "id", settings: "id", tolerance_periods: "starts_on",
  employees: "id", face_templates: "id", attendance_events: "id", permissions: "id", observations: "id",
  annulled_days: "id", failed_attempts: "id", alerts: "id", audit_log: "id", kiosk_challenges: "id",
};
const sha = (b) => createHash("sha256").update(b).digest("hex");
const manifest = { creado: new Date().toISOString(), proyecto: new URL(url).hostname.split(".")[0], tablas: {}, fotos: { total: 0, bytes: 0, fallidas: [] } };

mkdirSync(join(dest, "tablas"), { recursive: true });
for (const [table, order] of Object.entries(TABLES)) {
  const rows = [];
  let total = null;
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${url}/rest/v1/${table}?select=*&order=${order}`, {
      headers: { ...headers, Range: `${from}-${from + 999}`, "Range-Unit": "items", Prefer: "count=exact" },
    });
    if (!r.ok) throw new Error(`${table}: HTTP ${r.status}`);
    const page = await r.json();
    rows.push(...page);
    total = Number(r.headers.get("content-range")?.split("/")[1]);
    if (page.length < 1000) break;
  }
  const body = JSON.stringify(rows, null, 1);
  writeFileSync(join(dest, "tablas", `${table}.json`), body);
  manifest.tablas[table] = { filas: rows.length, total_en_servidor: total, sha256: sha(body) };
  console.log(`${rows.length === total ? "✓" : "✗"} ${table}: ${rows.length}/${total}`);
}

async function list(prefix) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await fetch(`${url}/storage/v1/object/list/evidencias`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
    });
    if (!r.ok) throw new Error(`listado ${prefix}: HTTP ${r.status}`);
    const page = await r.json();
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
const files = [];
for (const kind of await list("")) {
  for (const day of await list(kind.name)) {
    for (const f of await list(`${kind.name}/${day.name}`)) files.push(`${kind.name}/${day.name}/${f.name}`);
  }
}
let next = 0;
const sums = [];
await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (next < files.length) {
      const path = files[next++];
      const target = join(dest, "fotos", path);
      if (!existsSync(target)) {
        const r = await fetch(`${url}/storage/v1/object/evidencias/${path}`, { headers });
        if (!r.ok) {
          manifest.fotos.fallidas.push(path);
          continue;
        }
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, Buffer.from(await r.arrayBuffer()));
      }
      const b = readFileSync(target);
      manifest.fotos.total++;
      manifest.fotos.bytes += b.length;
      sums.push(`${sha(b)}  ${path}`);
    }
  }),
);
writeFileSync(join(dest, "fotos-sha256.txt"), sums.sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1)).join("\n"));
writeFileSync(join(dest, "manifiesto.json"), JSON.stringify(manifest, null, 2));
console.log(`✓ fotos: ${manifest.fotos.total}/${files.length} (${(manifest.fotos.bytes / 1048576).toFixed(1)} MB), fallidas: ${manifest.fotos.fallidas.length}`);
