/**
 * Base de pruebas AISLADA (PGlite: Postgres en memoria, sin red ni costo).
 * Aplica TODAS las migraciones de supabase/migrations en orden sobre una base
 * vacía con "stubs" mínimos de lo que Supabase da por hecho (esquemas auth y
 * storage, roles anon / authenticated / service_role, auth.uid()).
 *
 * Limitaciones frente a Supabase real (ver docs/CALENDARIO_LABORAL.md):
 *  - auth.uid() se simula con set_config('request.jwt.claim.sub', …); no hay GoTrue.
 *  - Los roles existen y RLS se evalúa de verdad con SET ROLE, pero no hay PostgREST
 *    (no se prueban las cabeceras ni la API REST).
 *  - storage es una tabla simulada (sin archivos).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

const MIGRATIONS = path.join(__dirname, "..", "..", "supabase", "migrations");

const STUBS = `
create schema if not exists extensions;
create schema if not exists auth;
create schema if not exists storage;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public, extensions, auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
grant execute on function auth.uid(), auth.role(), auth.jwt() to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint,
  allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid,
  metadata jsonb, created_at timestamptz default now());
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

/** Base nueva con todas las migraciones (o hasta `upTo`, sin incluirla; `skip` omite archivos). */
export async function freshDb(opts: { upTo?: string; skip?: string[] } = {}): Promise<PGlite> {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(STUBS);
  for (const f of migrationFiles()) {
    if (opts.upTo && f >= opts.upTo) break;
    if (opts.skip?.includes(f)) continue;
    const sql = readFileSync(path.join(MIGRATIONS, f), "utf8");
    try {
      await db.exec(`begin;\n${sql}\ncommit;`);
    } catch (e) {
      await db.exec("rollback;").catch(() => {});
      throw new Error(`Migración ${f}: ${(e as Error).message}`);
    }
  }
  return db;
}

export async function applyMigration(db: PGlite, file: string) {
  await db.exec(`begin;\n${readFileSync(path.join(MIGRATIONS, file), "utf8")}\ncommit;`);
}

/** Ejecuta como un rol de Supabase (RLS real) con un usuario simulado. */
export async function asRole<T>(db: PGlite, role: "anon" | "authenticated" | "service_role", userId: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId ?? ""}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}
