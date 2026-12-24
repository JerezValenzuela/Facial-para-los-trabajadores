/** Trabajadores y rostros FICTICIOS para probar el PIN de respaldo. */
import type { PGlite } from "@electric-sql/pglite";

export const ADMIN = "11111111-1111-4111-8111-111111111111";
export const NO_ADMIN = "22222222-2222-4222-8222-222222222222";

/** Vector base de una persona ficticia: longitud 1, en una dirección propia. */
export function face(seed: number): number[] {
  const v = Array.from({ length: 128 }, (_, i) => Math.sin(seed * 97.13 + i * (1.7 + seed * 0.31)));
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}
/** Punto a una distancia exacta de `from`, en dirección a `to`. */
export function toward(from: number[], to: number[], distance: number): number[] {
  const d = to.map((x, i) => x - from[i]);
  const n = Math.hypot(...d);
  return from.map((x, i) => x + (d[i] / n) * distance);
}
/** Desplaza un rostro en una dirección ajena a todos (ruido de luz o ángulo). */
export function noise(v: number[], amount: number, seed: number): number[] {
  const r = face(1000 + seed);
  return v.map((x, i) => x + r[i] * amount);
}
/** Cinco muestras muy parecidas (como un registro real, pero estables). */
export const samples = (v: number[]) => [0, 1, 2, 3, 4].map((i) => noise(v, 0.02, i));
export const vec = (v: number[]) => `[${v.join(",")}]`;

export type Seeded = { puc: string; rum: string; ids: Record<string, string>; faces: Record<string, number[]> };

/**
 * Pucará: ana y bea se parecen (0,40); carlos no se parece a nadie.
 * Rumicucho: diego y elsa se parecen (0,40).
 */
export async function seedWorkers(db: PGlite): Promise<Seeded> {
  await db.exec(`
    insert into public.branches (code, name) values ('pucara', 'Pucará'), ('rumicucho', 'Rumicucho') on conflict (code) do nothing;
    insert into public.settings (id) values (1) on conflict (id) do nothing;
    update public.settings set cooldown_seconds = 10, face_match_threshold = 0.5 where id = 1;`);
  const b = (await db.query<{ id: string; code: string }>("select id, code from public.branches")).rows;
  const puc = b.find((x) => x.code === "pucara")!.id;
  const rum = b.find((x) => x.code === "rumicucho")!.id;
  const ana = face(1);
  const diego = face(5);
  const faces: Record<string, number[]> = { ana, bea: toward(ana, face(2), 0.4), carlos: face(3), diego, elsa: toward(diego, face(6), 0.4) };
  const ids: Record<string, string> = {};
  const people: [string, string, string, string][] = [
    ["ana", "Ana Prueba", "1700000011", puc], ["bea", "Beatriz Ficticia", "1700000012", puc], ["carlos", "Carlos Simulado", "1700000013", puc],
    ["diego", "Diego Inventado", "1700000014", rum], ["elsa", "Elsa Imaginaria", "1700000015", rum],
  ];
  for (const [key, name, cedula, branch] of people) {
    ids[key] = (
      await db.query<{ id: string }>(
        "insert into public.employees (full_name, cedula, branch_id, position, entry_time, work_days, no_lunch_days, consent_at) values ($1, $2, $3, 'Vendedor', '07:00', '{1,2,3,4,5,6,7}', '{}', now()) returning id",
        [name, cedula, branch],
      )
    ).rows[0].id;
    for (const s of samples(faces[key])) await db.query("insert into public.face_templates (employee_id, descriptor) values ($1, $2)", [ids[key], vec(s)]);
  }
  return { puc, rum, ids, faces };
}
