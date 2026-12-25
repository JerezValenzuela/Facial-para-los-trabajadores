/**
 * SUPABASE DE PRUEBAS, 100 % local (sin red ni costo, sin tocar producción).
 *
 * Un servidor HTTP que habla el subconjunto de la API de Supabase que usa la aplicación
 * (REST, RPC, Auth con contraseña y Storage) sobre PGlite con TODAS las migraciones.
 * El SQL, los permisos por rol y RLS son los reales; lo simulado es el transporte y los
 * archivos (en memoria). Los datos son ficticios.
 *
 * Diferencias con Supabase real: no hay PostgREST (los filtros están reimplementados aquí),
 * una sola conexión (las peticiones se ejecutan en fila) y GoTrue es mínimo.
 */
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb } from "./pglite";

export const LOCAL_KEYS = { publishable: "sb_publishable_pruebas_locales", secret: "sb_secret_pruebas_locales" };
const JWT_SECRET = "solo-para-pruebas-locales";

type User = { id: string; email: string; password: string };
type Json = Record<string, unknown>;

export type LocalSupabase = {
  db: PGlite;
  url: string;
  files: Map<string, Buffer>;
  users: User[];
  /** Fallos provocados a propósito. */
  fail: { upload: number; rpc: Set<string> };
  requests: string[];
  addUser: (u: User) => Promise<void>;
  stop: () => Promise<void>;
};

const b64 = (v: unknown) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
function signJwt(user: User): string {
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600, session_id: randomUUID() })}`;
  return `${head}.${createHmac("sha256", JWT_SECRET).update(head).digest("base64url")}`;
}
function jwtSub(token: string | undefined): string | null {
  const [h, p, s] = (token ?? "").split(".");
  if (!h || !p || createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null;
  return (JSON.parse(Buffer.from(p, "base64url").toString()) as { sub: string }).sub;
}

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw Object.assign(new Error(`identificador inválido: ${s}`), { code: "PGRST100" });
  return `"${s}"`;
};
/** Divide por comas sin partir paréntesis: "a, b(c,d)" → ["a", "b(c,d)"]. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of s) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && !depth) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

export async function startLocalSupabase(opts: { port?: number; skip?: string[]; db?: PGlite } = {}): Promise<LocalSupabase> {
  const db = opts.db ?? (await freshDb({ skip: opts.skip }));
  const files = new Map<string, Buffer>();
  const users: User[] = [];
  const fail: LocalSupabase["fail"] = { upload: 0, rpc: new Set() };
  const requests: string[] = [];
  const refresh = new Map<string, User>();
  let queue: Promise<unknown> = Promise.resolve();
  /** Una petición a la vez, con el rol y el usuario de quien llama. */
  function run<T>(role: string, sub: string | null, fn: () => Promise<T>): Promise<T> {
    const job = queue.then(async () => {
      await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${sub ?? ""}', false);`);
      try {
        return await fn();
      } finally {
        await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
      }
    });
    queue = job.catch(() => undefined);
    return job;
  }

  /** Columna de FK entre dos tablas para "tabla(cols)". */
  async function embed(parent: string, child: string, cols: string): Promise<string> {
    const { rows } = await db.query<{ src: string; col: string; ref: string }>(
      `select c.conrelid::regclass::text src, a.attname col, f.attname ref from pg_constraint c
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
         join pg_attribute f on f.attrelid = c.confrelid and f.attnum = c.confkey[1]
        where c.contype = 'f' and ((c.conrelid = $1::regclass and c.confrelid = $2::regclass) or (c.conrelid = $2::regclass and c.confrelid = $1::regclass))`,
      [`public.${parent}`, `public.${child}`],
    );
    const fk = rows[0];
    if (!fk) throw Object.assign(new Error(`sin relación ${parent}-${child}`), { code: "PGRST200" });
    const list = cols === "count" ? "count(*)::int as count" : splitTop(cols).map((c) => `x.${ident(c)}`).join(",");
    if (fk.src.replace("public.", "") === parent)
      return `(select to_jsonb(q) from (select ${list} from public.${ident(child)} x where x.${ident(fk.ref)} = t.${ident(fk.col)}) q) as ${ident(child)}`;
    return `(select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (select ${list} from public.${ident(child)} x where x.${ident(fk.col)} = t.${ident(fk.ref)}) q) as ${ident(child)}`;
  }

  function where(params: URLSearchParams, values: unknown[]): string {
    const conds: string[] = [];
    const one = (col: string, expr: string): string => {
      const not = expr.startsWith("not.");
      const [, op, raw] = /^([a-z]+)\.([\s\S]*)$/.exec(not ? expr.slice(4) : expr) ?? [];
      const c = `t.${ident(col)}`;
      const push = (v: unknown) => `$${values.push(v)}`;
      let sql: string;
      if (op === "is") sql = `${c} is ${raw === "null" ? "null" : raw === "true" ? "true" : "false"}`;
      else if (op === "in") sql = `${c}::text in (${raw.slice(1, -1).split(",").map((v) => push(v.replace(/^"|"$/g, ""))).join(",") || "null"})`;
      else {
        const sign = ({ eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" } as Record<string, string>)[op];
        if (!sign) throw Object.assign(new Error(`operador no soportado ${op}`), { code: "PGRST100" });
        sql = `${c} ${sign} ${push(raw)}`;
      }
      return not ? `not (${sql})` : sql;
    };
    for (const [k, v] of params) {
      if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
      if (k === "or") {
        conds.push(`(${splitTop(v.slice(1, -1)).map((p) => one(p.slice(0, p.indexOf(".")), p.slice(p.indexOf(".") + 1))).join(" or ")})`);
      } else conds.push(one(k, v));
    }
    return conds.length ? ` where ${conds.join(" and ")}` : "";
  }

  async function projection(table: string, select: string | null): Promise<string> {
    const parts = await Promise.all(
      splitTop(select ?? "*").map(async (p) => {
        const m = /^([a-z_]+)\((.*)\)$/.exec(p);
        if (m) return embed(table, m[1], m[2]);
        return p === "*" ? "t.*" : `t.${ident(p)}`;
      }),
    );
    return parts.join(", ");
  }

  async function rest(req: IncomingMessage, path: string, params: URLSearchParams, body: string, role: string, sub: string | null) {
    const prefer = String(req.headers.prefer ?? "");
    const rpc = /^rpc\/([a-z_]+)$/.exec(path);
    if (rpc) {
      const name = rpc[1];
      if (fail.rpc.has(name)) throw Object.assign(new Error("fallo simulado"), { code: "XX000" });
      const args = (body ? JSON.parse(body) : {}) as Json;
      return run(role, sub, async () => {
        const { rows } = await db.query<{ oid: number; names: string[]; types: string[]; set: boolean; void: boolean; ndef: number; nin: number }>(
          `select p.oid::int oid, coalesce(p.proargnames[1:p.pronargs], '{}') names, (select coalesce(array_agg(format_type(x, null) order by o), '{}') from unnest(p.proargtypes) with ordinality u(x, o)) types,
                  p.proretset set, p.prorettype = 'void'::regtype void, p.pronargdefaults::int ndef, p.pronargs::int nin
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`,
          [name],
        );
        const given = Object.keys(args).filter((k) => args[k] !== undefined);
        const f = rows.find((r) => given.every((g) => r.names.includes(g)) && r.names.slice(0, r.nin - r.ndef).every((n) => given.includes(n)));
        if (!f) throw Object.assign(new Error(`Could not find the function public.${name}`), { code: "PGRST202" });
        const cols = given.map((g) => `${ident(g)} ${f.types[f.names.indexOf(g)].replace(/^vector/, "extensions.vector")}`);
        const call = `public.${ident(name)}(${given.map((g) => `${ident(g)} => a.${ident(g)}`).join(", ")})`;
        const from = given.length ? `json_to_record($1::json) as a(${cols.join(", ")})` : "(select 1) a";
        const values = given.length ? [JSON.stringify(args)] : [];
        if (f.set) {
          const r = await db.query<{ j: unknown }>(`select coalesce(jsonb_agg(to_jsonb(r)), '[]') j from ${from}, lateral ${call} r`, values);
          return { status: 200, body: r.rows[0].j };
        }
        const r = await db.query<{ j: unknown }>(`select ${f.void ? `null::jsonb j from ${from}, lateral (select ${call}) z` : `to_jsonb(${call}) j from ${from}`}`, values);
        return { status: f.void ? 204 : 200, body: f.void ? undefined : r.rows[0]?.j ?? null };
      });
    }

    const table = path;
    const values: unknown[] = [];
    return run(role, sub, async () => {
      const exists = await db.query("select 1 from pg_class where oid = to_regclass($1)", [`public.${table}`]);
      if (!exists.rows.length) throw Object.assign(new Error(`Could not find the table 'public.${table}'`), { code: "PGRST205" });
      const single = String(req.headers.accept ?? "").includes("vnd.pgrst.object");
      let rows: unknown[] = [];
      let total: number | null = null;
      if (req.method === "GET") {
        const proj = await projection(table, params.get("select"));
        const w = where(params, values);
        const order = params.get("order");
        const o = order
          ? ` order by ${order.split(",").map((x) => { const [c, ...m] = x.split("."); return `t.${ident(c)} ${m.includes("desc") ? "desc" : "asc"}${m.includes("nullslast") ? " nulls last" : ""}`; }).join(", ")}`
          : "";
        const range = /^(\d+)-(\d+)$/.exec(String(req.headers.range ?? ""));
        const limit = params.get("limit") ?? (range ? String(Number(range[2]) - Number(range[1]) + 1) : null);
        const offset = params.get("offset") ?? (range ? range[1] : null);
        const r = await db.query<{ j: unknown }>(
          `select to_jsonb(q) j from (select ${proj} from public.${ident(table)} t${w}${o}${limit ? ` limit ${Number(limit)}` : ""}${offset ? ` offset ${Number(offset)}` : ""}) q`,
          values,
        );
        rows = r.rows.map((x) => x.j);
        if (prefer.includes("count=exact")) {
          const v2: unknown[] = [];
          total = (await db.query<{ n: number }>(`select count(*)::int n from public.${ident(table)} t${where(params, v2)}`, v2)).rows[0].n;
        }
      } else {
        const ret = prefer.includes("return=representation");
        const proj = ret ? await projection(table, params.get("select")) : "1 as x";
        let sql: string;
        if (req.method === "POST") {
          const list = ([] as Json[]).concat(JSON.parse(body) as Json | Json[]);
          const cols = [...new Set(list.flatMap((r) => Object.keys(r)))];
          values.push(JSON.stringify(list));
          const conflict = params.get("on_conflict");
          const names = cols.map(ident).join(", ");
          sql = `insert into public.${ident(table)} (${names}) select ${names} from jsonb_populate_recordset(null::public.${ident(table)}, $1::jsonb)`;
          if (prefer.includes("resolution=merge-duplicates"))
            sql += ` on conflict (${(conflict ?? "id").split(",").map(ident).join(",")}) do update set ${cols.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(", ")}`;
          else if (prefer.includes("resolution=ignore-duplicates")) sql += ` on conflict${conflict ? ` (${conflict.split(",").map(ident).join(",")})` : ""} do nothing`;
        } else if (req.method === "PATCH") {
          const patch = JSON.parse(body) as Json;
          values.push(JSON.stringify(patch));
          sql = `update public.${ident(table)} t set ${Object.keys(patch).map((c) => `${ident(c)} = (select r.${ident(c)} from jsonb_populate_record(null::public.${ident(table)}, $1::jsonb) r)`).join(", ")}${where(params, values)}`;
        } else sql = `delete from public.${ident(table)} t${where(params, values)}`;
        // La fila escrita se devuelve completa y luego se proyecta (como PostgREST).
        const done = await db.query<{ j: unknown }>(
          `with t as (${sql} returning ${req.method === "POST" ? "*" : "t.*"}) select to_jsonb(q) j from (select ${proj} from t) q`,
          values,
        );
        rows = ret ? done.rows.map((x) => x.j) : [];
        if (!ret) return { status: req.method === "POST" ? 201 : 204, body: undefined };
      }
      if (single) {
        if (rows.length !== 1) throw Object.assign(new Error("Cannot coerce the result to a single JSON object"), { code: "PGRST116", details: `The result contains ${rows.length} rows`, status: 406 });
        return { status: 200, body: rows[0] };
      }
      return { status: req.method === "POST" ? 201 : 200, body: rows, headers: { "Content-Range": `0-${Math.max(0, rows.length - 1)}/${total ?? "*"}` } };
    });
  }

  async function auth(req: IncomingMessage, path: string, params: URLSearchParams, body: string, token: string | undefined) {
    const pub = (u: User) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() });
    const session = (u: User) => {
      const r = randomUUID();
      refresh.set(r, u);
      return { access_token: signJwt(u), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: r, user: pub(u) };
    };
    if (path === "token") {
      const b = JSON.parse(body) as Json;
      const u = params.get("grant_type") === "password" ? users.find((x) => x.email === b.email && x.password === b.password) : refresh.get(String(b.refresh_token));
      return u ? { status: 200, body: session(u) } : { status: 400, body: { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" } };
    }
    if (path === "user") {
      const u = users.find((x) => x.id === jwtSub(token));
      return u ? { status: 200, body: pub(u) } : { status: 403, body: { code: 403, error_code: "bad_jwt", msg: "invalid JWT" } };
    }
    if (path === ".well-known/jwks.json") return { status: 200, body: { keys: [] } };
    return { status: 204, body: undefined };
  }

  async function storage(req: IncomingMessage, path: string, params: URLSearchParams, raw: Buffer, role: string, url: string) {
    const signed = /^object\/sign\/(evidencias)\/(.+)$/.exec(path);
    if (signed && req.method === "GET") {
      const f = files.get(signed[2]);
      const [exp, sig] = (params.get("token") ?? "").split(".");
      const good = createHmac("sha256", JWT_SECRET).update(`${signed[2]}:${exp}`).digest("base64url") === sig && Number(exp) > Date.now();
      return f && good ? { status: 200, raw: f } : { status: 400, body: { error: "InvalidJWT", message: "invalid signature" } };
    }
    // El bucket es privado: sin la llave del servidor no se lee, lista, sube ni borra nada.
    if (role !== "service_role") return { status: 400, body: { statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" } };
    if (path === "object/sign/evidencias") {
      const b = JSON.parse(raw.toString()) as { expiresIn: number; paths: string[] };
      return {
        status: 200,
        body: b.paths.map((p) => {
          const exp = Date.now() + b.expiresIn * 1000;
          const t = `${exp}.${createHmac("sha256", JWT_SECRET).update(`${p}:${exp}`).digest("base64url")}`;
          return files.has(p) ? { path: p, error: null, signedURL: `/object/sign/evidencias/${p}?token=${t}` } : { path: p, error: "Either the object does not exist or you do not have access to it", signedURL: null };
        }),
      };
    }
    if (path === "object/list/evidencias") {
      const b = JSON.parse(raw.toString()) as { prefix: string };
      const base = b.prefix ? `${b.prefix}/` : "";
      const names = new Set([...files.keys()].filter((k) => k.startsWith(base)).map((k) => k.slice(base.length).split("/")[0]));
      return { status: 200, body: [...names].map((name) => ({ name, id: files.has(base + name) ? randomUUID() : null })) };
    }
    if (path === "object/evidencias" && req.method === "DELETE") {
      const { prefixes } = JSON.parse(raw.toString()) as { prefixes: string[] };
      const gone = prefixes.filter((p) => files.delete(p));
      return { status: 200, body: gone.map((name) => ({ name })) };
    }
    const up = /^object\/evidencias\/(.+)$/.exec(path);
    if (up && req.method === "POST") {
      if (fail.upload > 0) {
        fail.upload--;
        return { status: 500, body: { statusCode: "500", error: "Internal", message: "fallo simulado de almacenamiento" } };
      }
      if (files.has(up[1])) return { status: 400, body: { statusCode: "409", error: "Duplicate", message: "The resource already exists" } };
      files.set(up[1], raw);
      return { status: 200, body: { Id: randomUUID(), Key: `evidencias/${up[1]}`, path: up[1] } };
    }
    return { status: 404, body: { message: `storage no soportado: ${req.method} ${path} ${url}` } };
  }

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const u = new URL(req.url ?? "/", "http://x");
      const raw = Buffer.concat(chunks);
      const key = String(req.headers.apikey ?? "");
      const token = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
      const sub = jwtSub(token);
      const role = key === LOCAL_KEYS.secret ? "service_role" : sub ? "authenticated" : "anon";
      const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
      requests.push(`${req.method} ${u.pathname}`);
      const [, area, , ...restPath] = u.pathname.split("/");
      const path = decodeURIComponent(restPath.join("/"));
      try {
        if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
        const out: { status: number; body?: unknown; raw?: Buffer; headers?: Record<string, string> } =
          area === "rest" ? await rest(req, path, u.searchParams, raw.toString(), role, sub)
          : area === "auth" ? await auth(req, path, u.searchParams, raw.toString(), token)
          : area === "storage" ? await storage(req, path, u.searchParams, raw, role, u.pathname)
          : { status: 404, body: { message: "no encontrado" } };
        if (out.raw) return void res.writeHead(200, { ...cors, "Content-Type": "image/jpeg" }).end(out.raw);
        res.writeHead(out.status, { ...cors, "Content-Type": "application/json", ...out.headers }).end(out.body === undefined ? undefined : JSON.stringify(out.body));
      } catch (e) {
        const err = e as { code?: string; message: string; detail?: string; details?: string; hint?: string; status?: number };
        const status = err.status ?? (err.code?.startsWith("PGRST2") ? 404 : err.code === "42501" ? 403 : 400);
        res.writeHead(status, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ code: err.code ?? "XX000", message: err.message, details: err.detail ?? err.details ?? null, hint: err.hint ?? null }));
      }
    });
  });
  await new Promise<void>((r) => server.listen(opts.port ?? 0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return {
    db,
    url: `http://127.0.0.1:${port}`,
    files,
    users,
    fail,
    requests,
    addUser: async (u) => {
      users.push(u);
      await run("postgres", null, () => db.query("insert into auth.users (id, email) values ($1, $2)", [u.id, u.email]));
    },
    stop: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await db.close();
    },
  };
}
