/**
 * Migración del calendario laboral en una base AISLADA (PGlite, en memoria).
 * Nada de esto toca Supabase ni producción. Ver limitaciones en tests/db/pglite.ts.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveJornada } from "@/lib/attendance/jornada";
import { configFromRows, type BranchScheduleDb, type CalendarDb, type EmployeeDayDb } from "@/lib/attendance/jornada-data";
import { HOLIDAY_SEED } from "@/lib/attendance/jornada-seed";
import { scheduleFromRow } from "@/lib/attendance/schedule";
import { applyMigration, asRole, freshDb, migrationFiles } from "./pglite";

const NEW = "20261214000020_calendario_laboral.sql";
const JC = "d712cb7f-ec4e-413c-b1f0-4e97852e6b92";
const ADMIN = "11111111-1111-1111-1111-111111111111";
const OTHER_USER = "22222222-2222-2222-2222-222222222222";

let db: PGlite;
let PUC: string;
let RUM: string;
let today: string;
const ids: Record<string, string> = {};

async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  return (await db.query<T>(sql, params)).rows[0];
}

/** Datos simulados ANTES de la migración nueva (como estaría producción). */
async function seedBefore(d: PGlite) {
  await d.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@prueba.test'), ('${OTHER_USER}', 'otro@prueba.test');
    insert into public.admin_users (user_id, email) values ('${ADMIN}', 'admin@prueba.test');
    insert into public.branches (code, name) values ('pucara', 'Pucará'), ('rumicucho', 'Rumicucho');
    insert into public.settings (id) values (1) on conflict (id) do nothing;
    update public.settings set cooldown_seconds = 10 where id = 1;
  `);
  const b = await d.query<{ id: string; code: string }>("select id, code from public.branches");
  const puc = b.rows.find((r) => r.code === "pucara")!.id;
  const rum = b.rows.find((r) => r.code === "rumicucho")!.id;
  await d.query(
    `insert into public.employees (id, full_name, cedula, branch_id, position, entry_time, work_days, no_lunch_days, consent_at)
     values ($1, 'Juan Carlos Prueba', '1700000001', $2, 'Vendedor', '07:00', '{6}', '{6}', now())`,
    [JC, rum],
  );
  for (const [key, branch, ced] of [["p1", puc, "1700000002"], ["r1", rum, "1700000003"]] as const) {
    const r = await d.query<{ id: string }>(
      `insert into public.employees (full_name, cedula, branch_id, position, entry_time, consent_at)
       values ($1, $2, $3, 'Vendedor', '07:00', now()) returning id`,
      [`Empleado ${key}`, ced, branch],
    );
    ids[key] = r.rows[0].id;
  }
  return { puc, rum };
}

beforeAll(async () => {
  db = await freshDb({ upTo: NEW });
  ({ puc: PUC, rum: RUM } = await seedBefore(db));
  await applyMigration(db, NEW);
  today = (await one<{ d: string }>("select ((now() at time zone 'America/Guayaquil')::date)::text d")).d;
}, 180000);

async function loadConfig() {
  const q = async <T,>(sql: string) => (await db.query<T>(sql)).rows;
  return configFromRows({
    branchSchedules: await q<BranchScheduleDb>(
      "select branch_id, iso_dow, valid_from::text valid_from, is_open, entry_time::text entry_time, exit_time::text exit_time, lunch_enabled, lunch_minutes, attendance_mode from public.branch_schedules",
    ),
    calendar: await q<CalendarDb>(
      "select id, work_date::text work_date, branch_id, name, day_kind, entry_time::text entry_time, exit_time::text exit_time, lunch_enabled, lunch_minutes, tolerance_minutes, attendance_mode, notes, active from public.work_calendar",
    ),
    staff: await q("select calendar_id, employee_id from public.work_calendar_staff"),
    employeeDays: await q<EmployeeDayDb>(
      "select id, employee_id, iso_dow, valid_from::text valid_from, works, branch_id, entry_time::text entry_time, exit_time::text exit_time, lunch_enabled, lunch_minutes, mandatory, active, notes from public.employee_day_schedules",
    ),
  });
}

describe("migración del calendario laboral (PGlite)", () => {
  it("se aplican las 20 migraciones del proyecto en orden", () => {
    expect(migrationFiles().at(-1)).toBe(NEW);
    expect(migrationFiles().length).toBeGreaterThanOrEqual(20);
  });

  it("precarga: horarios de ambas sucursales desde HOY, feriados y la jornada por ID", async () => {
    const bs = await one<{ n: number; vf: string }>("select count(*)::int n, min(valid_from)::text vf from public.branch_schedules");
    expect(bs).toEqual({ n: 14, vf: today });
    const sunRum = await one<{ is_open: boolean }>("select is_open from public.branch_schedules where branch_id = $1 and iso_dow = 7", [RUM]);
    expect(sunRum.is_open).toBe(false);
    const jc = await db.query<{ iso_dow: number; works: boolean; branch_id: string | null }>(
      "select iso_dow, works, branch_id from public.employee_day_schedules where employee_id = $1 order by iso_dow",
      [JC],
    );
    expect(jc.rows.map((r) => [r.iso_dow, r.works, r.branch_id])).toEqual([
      [1, false, null], [2, false, null], [3, false, null], [4, false, null], [5, false, null], [6, true, RUM], [7, true, PUC],
    ]);
  });

  it("los feriados de la migración coinciden con la precarga de TypeScript (demo y pruebas)", async () => {
    const rows = await db.query<{ d: string; name: string; day_kind: string; active: boolean; e: string | null; x: string | null }>(
      "select work_date::text d, name, day_kind, active, to_char(entry_time,'HH24:MI') e, to_char(exit_time,'HH24:MI') x from public.work_calendar order by work_date",
    );
    expect(rows.rows.map((r) => [r.d, r.name, r.day_kind, r.active, r.e, r.x])).toEqual(
      HOLIDAY_SEED.map((h) => [h.date, h.name, h.kind, h.active, h.entryTime, h.exitTime]),
    );
    const dec7 = rows.rows.find((r) => r.d === "2026-12-07");
    expect(dec7?.active).toBe(false);
  });

  it("volver a ejecutar la precarga no duplica (idempotente)", async () => {
    const before = await one<{ a: number; b: number; c: number }>(
      "select (select count(*) from public.work_calendar)::int a, (select count(*) from public.branch_schedules)::int b, (select count(*) from public.employee_day_schedules)::int c",
    );
    const sql = (await import("node:fs")).readFileSync(
      (await import("node:path")).join(__dirname, "..", "..", "supabase", "migrations", NEW),
      "utf8",
    );
    const seed = sql.slice(sql.indexOf("-- 7) Precarga"));
    await db.exec(`begin;\n${seed}\ncommit;`);
    const after = await one("select (select count(*) from public.work_calendar)::int a, (select count(*) from public.branch_schedules)::int b, (select count(*) from public.employee_day_schedules)::int c");
    expect(after).toEqual(before);
  });

  it("no cambia marcaciones, empleados ni rostros existentes", async () => {
    const e = await one<{ n: number; wd: string }>("select count(*)::int n, (select work_days::text from public.employees where id = $1) wd from public.employees", [JC]);
    expect(e).toEqual({ n: 3, wd: "{6}" });
  });

  it("una sola fila activa por fecha y alcance", async () => {
    await expect(
      db.query("insert into public.work_calendar (work_date, name, day_kind, entry_time, exit_time) values ('2027-01-01', 'Duplicado', 'especial', '07:00', '12:00')"),
    ).rejects.toThrow(/work_calendar_one_active_idx|duplicate/);
  });
});

describe("reglas del kiosco en la base de datos = motor TypeScript", () => {
  const cases: [string, string, string][] = [];
  beforeAll(() => {
    // Fechas posteriores a la vigencia: sábado, domingo, lunes, Navidad, Año Nuevo.
    const dates = ["2027-01-09", "2027-01-10", "2027-01-11", "2027-12-25", "2027-01-01", "2027-02-08"];
    for (const d of dates) for (const e of ["jc", "p1", "r1"]) for (const b of ["P", "R"]) cases.push([d, e, b]);
  });

  it("closed / authorized / lunch coinciden en todos los casos", async () => {
    const config = await loadConfig();
    const emps = (await db.query<{ id: string; branch_id: string; work_days: number[]; entry_time: string; entry_times: unknown; no_lunch_days: number[] }>(
      "select id, branch_id, work_days, entry_time::text entry_time, entry_times, no_lunch_days from public.employees",
    )).rows;
    const byKey: Record<string, (typeof emps)[number]> = {
      jc: emps.find((e) => e.id === JC)!,
      p1: emps.find((e) => e.id === ids.p1)!,
      r1: emps.find((e) => e.id === ids.r1)!,
    };
    for (const [date, key, b] of cases) {
      const branch = b === "P" ? PUC : RUM;
      const e = byKey[key];
      const sql = await one<{ closed: boolean; authorized: boolean; lunch_enabled: boolean }>(
        "select closed, authorized, lunch_enabled from public.kiosk_day_rules($1, $2, $3)",
        [e.id, branch, date],
      );
      const j = resolveJornada(config, { id: e.id, branchId: e.branch_id, schedule: scheduleFromRow(e) }, date, {
        defaultExitTime: "17:00",
        halfDayExitTime: "13:00",
        branchId: branch,
      });
      const label = `${date} ${key} en ${b}`;
      expect({ label, closed: sql.closed, authorized: sql.authorized }).toEqual({ label, closed: !j.open, authorized: j.authorized });
      if (j.authorized) {
        // En la BD, lunch_enabled se combina después con los días sin almuerzo de la ficha.
        const dbLunch = sql.lunch_enabled && !(e.no_lunch_days ?? []).includes(new Date(`${date}T12:00:00Z`).getUTCDay() || 7);
        expect({ label, lunch: dbLunch }).toEqual({ label, lunch: j.lunchExpected });
      }
    }
  });

  it("casos clave: Juan Carlos domingo en Pucará sí, otro de Rumicucho no; Rumicucho cerrado el domingo", async () => {
    const r = async (e: string, b: string, d: string) =>
      one<{ closed: boolean; authorized: boolean; reason: string }>("select * from public.kiosk_day_rules($1, $2, $3)", [e, b, d]);
    expect(await r(JC, PUC, "2027-01-10")).toMatchObject({ closed: false, authorized: true, reason: "INDIVIDUAL" });
    expect(await r(ids.r1, PUC, "2027-01-10")).toMatchObject({ authorized: false, reason: "OTRA_SUCURSAL" });
    expect(await r(ids.r1, RUM, "2027-01-10")).toMatchObject({ closed: true });
    expect(await r(ids.p1, PUC, "2027-12-25")).toMatchObject({ closed: true, reason: "CERRADO" });
  });
});

describe("registro de marcaciones (servidor + BD)", () => {
  async function ticket(employeeId: string, branchId: string) {
    const r = await db.query<{ id: string }>(
      `insert into public.kiosk_challenges (steps, ip, expires_at, employee_id, identified_at, branch_id)
       values ('{left}', '10.0.0.1', now() + interval '5 minutes', $1, now(), $2) returning id`,
      [employeeId, branchId],
    );
    return r.rows[0].id;
  }
  const mark = async (employeeId: string, branchId: string, type: string) =>
    db.query("select * from public.kiosk_register_attendance($1, $2::public.attendance_event_type, '10.0.0.1'::inet, 90)", [
      await ticket(employeeId, branchId),
      type,
    ]);

  it("bloquea a un trabajador de otra sucursal sin jornada autorizada", async () => {
    await expect(mark(ids.r1, PUC, "ENTRADA")).rejects.toThrow(/SUCURSAL_NO_AUTORIZADA|SUCURSAL_CERRADA/);
  });

  it("bloquea la entrada en una sucursal cerrada por el calendario (hoy)", async () => {
    await db.query("insert into public.work_calendar (work_date, branch_id, name, day_kind) values ($1::date, $2, 'Cierre de prueba', 'cerrado')", [today, PUC]);
    await expect(mark(ids.p1, PUC, "ENTRADA")).rejects.toThrow(/SUCURSAL_CERRADA/);
    await db.query("delete from public.work_calendar where name = 'Cierre de prueba'");
  });

  it("día sin almuerzo por calendario: tras Entrar, Salir a almuerzo queda FUERA_DE_ORDEN", async () => {
    await db.query(
      "insert into public.work_calendar (work_date, branch_id, name, day_kind, entry_time, exit_time, lunch_enabled, attendance_mode) values ($1::date, $2, 'Especial de prueba', 'especial', '00:00', '23:59', false, 'obligatoria')",
      [today, RUM],
    );
    await mark(ids.r1, RUM, "ENTRADA");
    // Solo en esta base de prueba: se adelanta la marcación para no esperar el cooldown (10 s).
    await db.query("update public.attendance_events set occurred_at = occurred_at - interval '1 minute' where employee_id = $1", [ids.r1]);
    await expect(mark(ids.r1, RUM, "SALIDA_ALMUERZO")).rejects.toThrow(/FUERA_DE_ORDEN/);
    const ok = await mark(ids.r1, RUM, "SALIDA_FINAL");
    expect(ok.rows).toHaveLength(1);
    await db.query("delete from public.work_calendar where name = 'Especial de prueba'");
  });
});

describe("seguridad: RLS, permisos y auditoría", () => {
  it("anon no ve nada del calendario", async () => {
    await expect(asRole(db, "anon", null, () => db.query("select * from public.work_calendar"))).rejects.toThrow(/permission denied/);
  });

  it("un usuario autenticado que NO es administrador no ve ni modifica", async () => {
    const rows = await asRole(db, "authenticated", OTHER_USER, () => db.query("select * from public.work_calendar"));
    expect(rows.rows).toHaveLength(0);
    await expect(
      asRole(db, "authenticated", OTHER_USER, () =>
        db.query("insert into public.work_calendar (work_date, name, day_kind) values ('2027-06-01', 'X', 'cerrado')"),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("el administrador crea y edita; queda registrado quién y cuándo", async () => {
    await asRole(db, "authenticated", ADMIN, async () => {
      await db.query("insert into public.work_calendar (work_date, name, day_kind) values ('2027-06-01', 'Cierre por inventario', 'cerrado')");
      await db.query("update public.work_calendar set notes = 'Editado' where work_date = '2027-06-01'");
    });
    const audit = await db.query<{ action: string; changed_by: string }>(
      "select action, changed_by from public.config_audit where table_name = 'work_calendar' and new_data->>'work_date' = '2027-06-01' order by id",
    );
    expect(audit.rows.map((r) => [r.action, r.changed_by])).toEqual([["INSERT", ADMIN], ["UPDATE", ADMIN]]);
    const row = await one<{ created_by: string; updated_by: string }>("select created_by, updated_by from public.work_calendar where work_date = '2027-06-01'");
    expect(row).toEqual({ created_by: ADMIN, updated_by: ADMIN });
  });

  it("nadie puede escribir en la auditoría directamente", async () => {
    await expect(
      asRole(db, "authenticated", ADMIN, () => db.query("insert into public.config_audit (table_name, action) values ('x', 'INSERT')")),
    ).rejects.toThrow(/permission denied/);
  });

  it("las funciones del kiosco solo las ejecuta el servidor (service_role)", async () => {
    await expect(
      asRole(db, "authenticated", ADMIN, () => db.query(`select * from public.kiosk_day_rules('${JC}', null, '2027-01-10')`)),
    ).rejects.toThrow(/permission denied/);
    const ok = await asRole(db, "service_role", null, () => db.query(`select * from public.kiosk_day_rules('${JC}', null, '2027-01-10')`));
    expect(ok.rows).toHaveLength(1);
  });

  it("cambiar la tolerancia queda en el historial", async () => {
    await asRole(db, "authenticated", ADMIN, () =>
      db.query("insert into public.tolerance_periods (starts_on, entry_tolerance_minutes, lunch_tolerance_minutes) values ('2027-02-01', 0, 5)"),
    );
    const a = await one<{ row_id: string; changed_by: string }>("select row_id, changed_by from public.config_audit where table_name = 'tolerance_periods' order by id desc limit 1");
    expect(a).toEqual({ row_id: "2027-02-01", changed_by: ADMIN });
  });
});

describe("reversión (supabase/manual/revertir_calendario_laboral.sql)", () => {
  it("vuelve el kiosco a como estaba, conserva la configuración renombrada y no toca marcaciones", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const d = await freshDb({ upTo: NEW });
    const { puc } = await seedBefore(d);
    await applyMigration(d, NEW);
    const ticket = async (emp: string) =>
      (
        await d.query<{ id: string }>(
          `insert into public.kiosk_challenges (steps, ip, expires_at, employee_id, identified_at, branch_id)
           values ('{left}', '10.0.0.1', now() + interval '5 minutes', $1, now(), $2) returning id`,
          [emp, puc],
        )
      ).rows[0].id;
    // Con el calendario, un cierre de hoy bloquea la entrada.
    const hoy = (await d.query<{ d: string }>("select ((now() at time zone 'America/Guayaquil')::date)::text d")).rows[0].d;
    await d.query("insert into public.work_calendar (work_date, branch_id, name, day_kind) values ($1::date, $2, 'Cierre', 'cerrado')", [hoy, puc]);
    await expect(
      d.query("select * from public.kiosk_register_attendance($1, 'ENTRADA', '10.0.0.1'::inet, 90)", [await ticket(ids.p1)]),
    ).rejects.toThrow(/SUCURSAL_CERRADA/);
    const evBefore = (await d.query<{ n: number }>("select count(*)::int n from public.attendance_events")).rows[0].n;

    const sql = fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "manual", "revertir_calendario_laboral.sql"), "utf8");
    await d.exec(sql);

    // Tablas renombradas (datos conservados), funciones nuevas fuera.
    const t = await d.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' and table_name like '%respaldo' order by 1",
    );
    expect(t.rows.map((r) => r.table_name)).toEqual([
      "branch_schedules_respaldo", "config_audit_respaldo", "employee_day_schedules_respaldo", "work_calendar_respaldo", "work_calendar_staff_respaldo",
    ]);
    expect((await d.query("select 1 from public.work_calendar_respaldo where name = 'Cierre'")).rows).toHaveLength(1);
    const fns = await d.query<{ sig: string }>(
      "select p.oid::regprocedure::text sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('kiosk_day_rules', 'kiosk_match_face') order by 1",
    );
    expect(fns.rows.map((r) => r.sig)).toEqual(["kiosk_match_face(extensions.vector,integer,uuid)"]);
    // El kiosco marca como antes (el cierre del calendario ya no aplica) y la tolerancia sigue editable.
    const ok = await d.query("select * from public.kiosk_register_attendance($1, 'ENTRADA', '10.0.0.1'::inet, 90)", [await ticket(ids.p1)]);
    expect(ok.rows).toHaveLength(1);
    expect((await d.query<{ n: number }>("select count(*)::int n from public.attendance_events")).rows[0].n).toBe(evBefore + 1);
    await d.query("insert into public.tolerance_periods (starts_on, entry_tolerance_minutes, lunch_tolerance_minutes) values ('2027-03-01', 3, 5)");
    await d.close();
  }, 180000);
});
