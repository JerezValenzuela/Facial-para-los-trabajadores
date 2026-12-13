-- ============================================================================
-- CALENDARIO LABORAL v2 (jornadas por sucursal, calendario, jornadas
-- individuales, auditoría). SOLO AGREGA: no borra ni cambia tablas, columnas,
-- marcaciones, rostros, usuarios ni empleados existentes.
--
-- Jerarquía para resolver la jornada de un día (la misma en el servidor,
-- src/lib/attendance/jornada.ts, y en esta base de datos para el kiosco):
--   1. Cierre explícito en el calendario (día cerrado)
--   2. Excepción de fecha y trabajador (personal seleccionado del calendario)
--   3. Día del calendario (feriado, jornada especial…)
--   4. Jornada individual recurrente (employee_day_schedules)
--   5. Horario general de la sucursal (branch_schedules)
-- Sin filas aplicables, todo funciona EXACTAMENTE como antes (horario de la ficha).
--
-- Sin efecto retroactivo: los horarios generales y la jornada de Juan Carlos
-- rigen desde la fecha en que se aplica esta migración (hora de Ecuador). Los
-- días anteriores se calculan como siempre. El 07/12/2026 se carga INACTIVO.
--
-- Reversión: supabase/manual/revertir_calendario_laboral.sql
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) Horario general de cada sucursal por día de la semana (con vigencia)
-- ---------------------------------------------------------------------------
create table public.branch_schedules (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references public.branches (id) on delete cascade,
  iso_dow         smallint not null check (iso_dow between 1 and 7),
  valid_from      date not null,
  is_open         boolean not null default true,
  entry_time      time,
  exit_time       time,
  lunch_enabled   boolean not null default false,
  lunch_minutes   integer check (lunch_minutes between 0 and 180),
  attendance_mode text not null default 'obligatoria'
                  check (attendance_mode in ('obligatoria', 'rotativa', 'seleccionado')),
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_by      uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at      timestamptz not null default now(),
  constraint branch_schedules_unique unique (branch_id, iso_dow, valid_from),
  constraint branch_schedules_hours check (
    not is_open or (entry_time is not null and exit_time is not null and exit_time > entry_time)
  )
);
create index branch_schedules_created_by_idx on public.branch_schedules (created_by);
create index branch_schedules_updated_by_idx on public.branch_schedules (updated_by);
comment on table public.branch_schedules is 'Horario general por sucursal y día ISO (1=lunes…7=domingo), con fecha de vigencia.';

-- ---------------------------------------------------------------------------
-- 2) Calendario laboral: feriados, jornadas especiales, días cerrados
-- ---------------------------------------------------------------------------
create table public.work_calendar (
  id                uuid primary key default gen_random_uuid(),
  work_date         date not null,
  -- null = ambas sucursales; una fila de sucursal concreta tiene prioridad.
  branch_id         uuid references public.branches (id) on delete cascade,
  name              text not null check (char_length(btrim(name)) between 1 and 120),
  day_kind          text not null
                    check (day_kind in ('normal', 'feriado_nacional', 'feriado_local', 'especial', 'cerrado')),
  entry_time        time,
  exit_time         time,
  lunch_enabled     boolean not null default false,
  lunch_minutes     integer check (lunch_minutes between 0 and 180),
  tolerance_minutes integer check (tolerance_minutes between 0 and 120),
  attendance_mode   text not null default 'rotativa'
                    check (attendance_mode in ('obligatoria', 'rotativa', 'seleccionado')),
  notes             text check (notes is null or char_length(notes) <= 500),
  active            boolean not null default true,
  -- Clave de la precarga (idempotente): volver a cargar no duplica.
  seed_key          text unique,
  created_by        uuid default auth.uid() references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_by        uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at        timestamptz not null default now(),
  constraint work_calendar_hours check (
    day_kind = 'cerrado' or (entry_time is not null and exit_time is not null and exit_time > entry_time)
  )
);
-- Una sola fila ACTIVA por fecha y alcance (sucursal o ambas).
create unique index work_calendar_one_active_idx
  on public.work_calendar (work_date, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where active;
create index work_calendar_date_idx on public.work_calendar (work_date);
create index work_calendar_branch_idx on public.work_calendar (branch_id);
create index work_calendar_created_by_idx on public.work_calendar (created_by);
create index work_calendar_updated_by_idx on public.work_calendar (updated_by);
comment on table public.work_calendar is 'Calendario laboral: feriados, jornadas especiales y cierres por fecha y sucursal (null = ambas).';

-- Personal seleccionado de un día del calendario (modalidad "seleccionado").
create table public.work_calendar_staff (
  calendar_id uuid not null references public.work_calendar (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  created_by  uuid default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (calendar_id, employee_id)
);
create index work_calendar_staff_employee_idx on public.work_calendar_staff (employee_id);
create index work_calendar_staff_created_by_idx on public.work_calendar_staff (created_by);

-- ---------------------------------------------------------------------------
-- 3) Jornada individual por día y sucursal (reutilizable para cualquier trabajador)
-- ---------------------------------------------------------------------------
create table public.employee_day_schedules (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null references public.employees (id) on delete cascade,
  iso_dow       smallint not null check (iso_dow between 1 and 7),
  valid_from    date not null,
  -- false = ese día NO trabaja (no genera faltas, atrasos ni horas pendientes).
  works         boolean not null default true,
  branch_id     uuid references public.branches (id) on delete cascade,
  entry_time    time,
  exit_time     time,
  lunch_enabled boolean not null default false,
  lunch_minutes integer check (lunch_minutes between 0 and 180),
  -- true = asistencia obligatoria (si no marca: falta, salvo cierre o excepción del calendario).
  mandatory     boolean not null default true,
  active        boolean not null default true,
  notes         text check (notes is null or char_length(notes) <= 300),
  created_by    uuid default auth.uid() references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_by    uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  constraint employee_day_schedules_unique unique (employee_id, iso_dow, valid_from),
  constraint employee_day_schedules_hours check (
    not works or (branch_id is not null and entry_time is not null and exit_time is not null and exit_time > entry_time)
  )
);
create index employee_day_schedules_branch_idx on public.employee_day_schedules (branch_id);
create index employee_day_schedules_created_by_idx on public.employee_day_schedules (created_by);
create index employee_day_schedules_updated_by_idx on public.employee_day_schedules (updated_by);
comment on table public.employee_day_schedules is 'Jornada individual por día ISO y sucursal (autoriza marcar en esa sucursal ese día).';

-- ---------------------------------------------------------------------------
-- 4) Auditoría: quién cambió qué configuración y cuándo
-- ---------------------------------------------------------------------------
create table public.config_audit (
  id         bigint generated always as identity primary key,
  table_name text not null,
  row_id     text,
  action     text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data   jsonb,
  new_data   jsonb,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);
create index config_audit_changed_at_idx on public.config_audit (changed_at desc);
comment on table public.config_audit is 'Historial de cambios de horarios, calendario, jornadas individuales y tolerancias.';

create function public.config_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  insert into public.config_audit (table_name, row_id, action, old_data, new_data, changed_by)
  values (
    tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'starts_on', v_old ->> 'starts_on',
             concat_ws('/', coalesce(v_new, v_old) ->> 'calendar_id', coalesce(v_new, v_old) ->> 'employee_id')),
    tg_op, v_old, v_new, auth.uid()
  );
  return coalesce(new, old);
end;
$$;
revoke all on function public.config_audit_trigger() from public, anon, authenticated;

-- updated_at / updated_by automáticos
create function public.config_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;
revoke all on function public.config_touch() from public, anon, authenticated;

create trigger branch_schedules_touch before update on public.branch_schedules
  for each row execute function public.config_touch();
create trigger work_calendar_touch before update on public.work_calendar
  for each row execute function public.config_touch();
create trigger employee_day_schedules_touch before update on public.employee_day_schedules
  for each row execute function public.config_touch();

create trigger branch_schedules_audit after insert or update or delete on public.branch_schedules
  for each row execute function public.config_audit_trigger();
create trigger work_calendar_audit after insert or update or delete on public.work_calendar
  for each row execute function public.config_audit_trigger();
create trigger work_calendar_staff_audit after insert or update or delete on public.work_calendar_staff
  for each row execute function public.config_audit_trigger();
create trigger employee_day_schedules_audit after insert or update or delete on public.employee_day_schedules
  for each row execute function public.config_audit_trigger();
create trigger tolerance_periods_audit after insert or update or delete on public.tolerance_periods
  for each row execute function public.config_audit_trigger();

-- ---------------------------------------------------------------------------
-- 5) RLS: solo administradores (el kiosco usa funciones security definer)
-- ---------------------------------------------------------------------------
alter table public.branch_schedules enable row level security;
alter table public.work_calendar enable row level security;
alter table public.work_calendar_staff enable row level security;
alter table public.employee_day_schedules enable row level security;
alter table public.config_audit enable row level security;

revoke all on public.branch_schedules, public.work_calendar, public.work_calendar_staff,
  public.employee_day_schedules, public.config_audit from anon;

create policy branch_schedules_admin_all on public.branch_schedules
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy work_calendar_admin_all on public.work_calendar
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy work_calendar_staff_admin_all on public.work_calendar_staff
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy employee_day_schedules_admin_all on public.employee_day_schedules
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
-- La auditoría solo se lee (la escribe el trigger).
create policy config_audit_admin_select on public.config_audit
  for select to authenticated using ((select public.is_admin()));
revoke insert, update, delete on public.config_audit from authenticated;

-- ---------------------------------------------------------------------------
-- 6) Reglas del kiosco en la BASE DE DATOS (no se confía en el cliente)
-- ---------------------------------------------------------------------------
-- ¿Está cerrada la sucursal, puede marcar este empleado ahí y hay almuerzo hoy?
create function public.kiosk_day_rules(p_employee_id uuid, p_branch_id uuid, p_date date)
returns table (closed boolean, authorized boolean, lunch_enabled boolean, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_emp   public.employees%rowtype;
  v_dow   smallint := extract(isodow from p_date)::smallint;
  v_cal   public.work_calendar%rowtype;
  v_ind   public.employee_day_schedules%rowtype;
  v_bs    public.branch_schedules%rowtype;
  v_staff boolean;
  v_home  boolean;
begin
  select * into v_emp from public.employees e where e.id = p_employee_id;
  if not found then
    return query select false, false, true, 'EMPLEADO';
    return;
  end if;
  v_home := p_branch_id is null or v_emp.branch_id = p_branch_id;

  -- 1-3) Calendario: la fila de la sucursal tiene prioridad sobre "ambas".
  select * into v_cal from public.work_calendar c
   where c.active and c.work_date = p_date and (c.branch_id = p_branch_id or c.branch_id is null)
   order by (c.branch_id is null) asc
   limit 1;
  if found then
    if v_cal.day_kind = 'cerrado' then
      return query select true, false, false, 'CERRADO';
      return;
    end if;
    v_staff := exists (select 1 from public.work_calendar_staff s
                        where s.calendar_id = v_cal.id and s.employee_id = p_employee_id);
    if v_cal.attendance_mode = 'seleccionado' then
      return query select false, v_staff, v_cal.lunch_enabled, case when v_staff then 'CALENDARIO' else 'NO_SELECCIONADO' end;
      return;
    end if;
    -- Otra sucursal: solo con jornada individual ese día en esta sucursal.
    if not v_home and not v_staff then
      select * into v_ind from public.employee_day_schedules d
       where d.employee_id = p_employee_id and d.iso_dow = v_dow and d.active and d.valid_from <= p_date
       order by d.valid_from desc limit 1;
      if not found or not v_ind.works or v_ind.branch_id is distinct from p_branch_id then
        return query select false, false, v_cal.lunch_enabled, 'OTRA_SUCURSAL';
        return;
      end if;
    end if;
    return query select false, true, v_cal.lunch_enabled, 'CALENDARIO';
    return;
  end if;

  -- 4) Jornada individual
  select * into v_ind from public.employee_day_schedules d
   where d.employee_id = p_employee_id and d.iso_dow = v_dow and d.active and d.valid_from <= p_date
   order by d.valid_from desc limit 1;
  if found and v_ind.works then
    if v_ind.branch_id = p_branch_id or p_branch_id is null then
      return query select false, true, v_ind.lunch_enabled, 'INDIVIDUAL';
      return;
    end if;
  end if;
  if not v_home then
    return query select false, false, true, 'OTRA_SUCURSAL';
    return;
  end if;

  -- 5) Horario general de la sucursal
  select * into v_bs from public.branch_schedules b
   where b.branch_id = p_branch_id and b.iso_dow = v_dow and b.valid_from <= p_date
   order by b.valid_from desc limit 1;
  if found then
    if not v_bs.is_open then
      return query select true, false, false, 'CERRADO';
      return;
    end if;
    return query select false, true, v_bs.lunch_enabled, 'SUCURSAL';
    return;
  end if;

  -- Sin configuración: como antes.
  return query select false, true, true, 'SIN_CONFIGURACION';
end;
$$;
revoke all on function public.kiosk_day_rules(uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.kiosk_day_rules(uuid, uuid, date) to service_role;

-- Reconocimiento: además de la sucursal, los empleados con jornada individual
-- ese día en esta sucursal (los calcula el servidor; la BD vuelve a validar al marcar).
drop function if exists public.kiosk_match_face(extensions.vector, integer, uuid);
create function public.kiosk_match_face(
  p_descriptor extensions.vector(128),
  p_limit integer default 3,
  p_branch_id uuid default null,
  p_extra_employee_ids uuid[] default null
)
returns table (employee_id uuid, full_name text, branch_id uuid, distance real)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.full_name, e.branch_id,
         min(extensions.l2_distance(ft.descriptor, p_descriptor))::real as distance
  from public.face_templates ft
  join public.employees e on e.id = ft.employee_id
  where e.active
    and e.consent_at is not null
    and e.consent_revoked_at is null
    and (p_branch_id is null or e.branch_id = p_branch_id
         or e.id = any (coalesce(p_extra_employee_ids, '{}'::uuid[])))
  group by e.id, e.full_name, e.branch_id
  order by distance asc
  limit greatest(1, least(p_limit, 10));
$$;
revoke all on function public.kiosk_match_face(extensions.vector, integer, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.kiosk_match_face(extensions.vector, integer, uuid, uuid[]) to service_role;

-- Registro: misma firma y mismo orden obligatorio; ahora además valida en la BD
-- sucursal cerrada, autorización en otra sucursal y días sin almuerzo del calendario.
create or replace function public.kiosk_register_attendance(
  p_challenge_id uuid,
  p_event_type public.attendance_event_type,
  p_ip inet,
  p_ticket_ttl_seconds integer default 90
)
returns table (
  event_id uuid,
  employee_id uuid,
  event_type public.attendance_event_type,
  occurred_at timestamptz,
  work_date date,
  branch_id uuid
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ch       public.kiosk_challenges%rowtype;
  v_emp      public.employees%rowtype;
  v_today    date := (now() at time zone 'America/Guayaquil')::date;
  v_last     public.attendance_event_type;
  v_last_at  timestamptz;
  v_cooldown integer;
  v_id       uuid;
  v_entry    time;
  v_cutoff   time;
  v_lunch    boolean := true;
  v_allowed  boolean;
  v_branch   uuid;
  v_rules    record;
begin
  select * into v_ch from public.kiosk_challenges c where c.id = p_challenge_id for update;
  if not found or v_ch.identified_at is null or v_ch.employee_id is null then
    raise exception 'TICKET_INVALIDO' using errcode = 'P0001';
  end if;
  if v_ch.marked_at is not null then
    raise exception 'TICKET_USADO' using errcode = 'P0001';
  end if;
  if v_ch.identified_at < now() - make_interval(secs => p_ticket_ttl_seconds) then
    raise exception 'TICKET_EXPIRADO' using errcode = 'P0001';
  end if;
  if v_ch.ip is distinct from p_ip then
    raise exception 'TICKET_IP' using errcode = 'P0001';
  end if;
  select * into v_emp from public.employees e where e.id = v_ch.employee_id for update;
  if not found or not v_emp.active then
    raise exception 'EMPLEADO_INACTIVO' using errcode = 'P0001';
  end if;
  select s.cooldown_seconds into v_cooldown from public.settings s where s.id = 1;
  select max(e.event_type) into v_last
  from public.attendance_events e
  where e.employee_id = v_emp.id and e.work_date = v_today;
  select max(e.occurred_at) into v_last_at
  from public.attendance_events e
  where e.employee_id = v_emp.id and e.work_date >= v_today - 1;
  if v_last_at is not null and now() - v_last_at < make_interval(secs => coalesce(v_cooldown, 60)) then
    raise exception 'COOLDOWN' using errcode = 'P0001';
  end if;
  if v_last = 'SALIDA_FINAL' then
    raise exception 'JORNADA_COMPLETA' using errcode = 'P0001';
  end if;

  -- Calendario laboral: sucursal cerrada u otra sucursal sin autorización.
  -- Solo bloquea la ENTRADA: quien ya entró siempre puede terminar su jornada.
  v_branch := coalesce(v_ch.branch_id, v_emp.branch_id);
  select * into v_rules from public.kiosk_day_rules(v_emp.id, v_branch, v_today);
  if v_last is null and v_rules.closed then
    raise exception 'SUCURSAL_CERRADA' using errcode = 'P0001';
  end if;
  if v_last is null and not v_rules.authorized then
    raise exception 'SUCURSAL_NO_AUTORIZADA' using errcode = 'P0001';
  end if;

  if v_last = 'ENTRADA' then
    select (e.occurred_at at time zone 'America/Guayaquil')::time into v_entry
    from public.attendance_events e
    where e.employee_id = v_emp.id and e.work_date = v_today and e.event_type = 'ENTRADA';
    select s.no_lunch_after_time into v_cutoff from public.settings s where s.id = 1;
    v_lunch := not (extract(isodow from v_today)::smallint = any (v_emp.no_lunch_days))
               and not (v_cutoff is not null and v_entry is not null and v_entry >= v_cutoff)
               and coalesce(v_rules.lunch_enabled, true);
  end if;
  v_allowed := case
    when v_last is null then p_event_type = 'ENTRADA'
    when v_last = 'ENTRADA' then p_event_type = 'SALIDA_FINAL' or (p_event_type = 'SALIDA_ALMUERZO' and v_lunch)
    when v_last = 'SALIDA_ALMUERZO' then p_event_type = 'REGRESO_ALMUERZO'
    when v_last = 'REGRESO_ALMUERZO' then p_event_type = 'SALIDA_FINAL'
    else false
  end;
  if not v_allowed then
    raise exception 'FUERA_DE_ORDEN' using errcode = 'P0001';
  end if;

  insert into public.attendance_events
    (employee_id, branch_id, event_type, ip, user_agent, match_distance, evidence_path, scene_path, challenge_id)
  values
    (v_emp.id, v_branch, p_event_type, p_ip,
     v_ch.user_agent, v_ch.match_distance, v_ch.evidence_path, v_ch.scene_path, v_ch.id)
  returning id into v_id;
  update public.kiosk_challenges c set marked_at = now() where c.id = v_ch.id;
  return query
    select a.id, a.employee_id, a.event_type, a.occurred_at, a.work_date, a.branch_id
    from public.attendance_events a
    where a.id = v_id;
end;
$$;
revoke all on function public.kiosk_register_attendance(uuid, public.attendance_event_type, inet, integer) from public, anon, authenticated;
grant execute on function public.kiosk_register_attendance(uuid, public.attendance_event_type, inet, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 7) Precarga (idempotente: volver a ejecutarla no duplica)
-- ---------------------------------------------------------------------------
-- Horario general por sucursal (vigente desde hoy). Lunes a viernes 07–17 con
-- almuerzo; sábado 07–13 sin almuerzo; domingo: Pucará 08–12 rotativo, Rumicucho cerrado.
insert into public.branch_schedules
  (branch_id, iso_dow, valid_from, is_open, entry_time, exit_time, lunch_enabled, lunch_minutes, attendance_mode)
select b.id, d.dow, (now() at time zone 'America/Guayaquil')::date,
       case when d.dow = 7 then b.code = 'pucara' else true end,
       case when d.dow = 7 then (case when b.code = 'pucara' then time '08:00' end) else time '07:00' end,
       case when d.dow = 7 then (case when b.code = 'pucara' then time '12:00' end)
            when d.dow = 6 then time '13:00' else time '17:00' end,
       d.dow <= 5,
       case when d.dow <= 5 then 60 end,
       case when d.dow = 7 then 'rotativa' else 'obligatoria' end
from public.branches b
cross join generate_series(1, 7) as d(dow)
where b.code in ('pucara', 'rumicucho')
on conflict (branch_id, iso_dow, valid_from) do nothing;

-- Feriados (fechas efectivas de descanso, con traslados). Fuente nacional:
-- Calendario de feriados nacionales 2025-2030 (Ministerio de Producción).
-- Laborables por defecto: ambas sucursales 07:00–13:00, sin almuerzo, rotativo,
-- tolerancia 5 min. Navidad: cerrado. 07/12/2026: INACTIVO (ya pasó; no cambia históricos).
insert into public.work_calendar
  (seed_key, work_date, branch_id, name, day_kind, entry_time, exit_time, lunch_enabled,
   tolerance_minutes, attendance_mode, notes, active)
values
  ('feriado-2026-12-07', date '2026-12-07', null, 'Fundación de Quito (trasladado)', 'feriado_local', '07:00', '13:00', false, 5, 'rotativa',
   'Feriado local de Quito, trasladado del domingo 06/12. Cargado INACTIVO: es una fecha pasada y activarlo cambia sus resultados. No figura en el calendario nacional; confirmar con la ordenanza o decreto.', false),
  ('feriado-2026-12-25', date '2026-12-25', null, 'Navidad', 'cerrado', null, null, false, null, 'rotativa',
   'Cerrado por defecto. Se puede cambiar a feriado laborable desde Calendario laboral.', true),
  ('feriado-2027-01-01', date '2027-01-01', null, 'Año Nuevo', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa', null, true),
  ('feriado-2027-02-08', date '2027-02-08', null, 'Carnaval', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa', null, true),
  ('feriado-2027-02-09', date '2027-02-09', null, 'Carnaval', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa', null, true),
  ('feriado-2027-03-26', date '2027-03-26', null, 'Viernes Santo', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa', null, true),
  ('feriado-2027-04-30', date '2027-04-30', null, 'Día del Trabajo (trasladado)', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa',
   'Trasladado del sábado 01/05.', true),
  ('feriado-2027-05-24', date '2027-05-24', null, 'Batalla de Pichincha', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa', null, true),
  ('feriado-2027-08-09', date '2027-08-09', null, 'Primer Grito de Independencia (trasladado)', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa',
   'Trasladado del martes 10/08.', true),
  ('feriado-2027-10-08', date '2027-10-08', null, 'Independencia de Guayaquil (trasladado)', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa',
   'Trasladado del sábado 09/10.', true),
  ('feriado-2027-11-01', date '2027-11-01', null, 'Independencia de Cuenca (trasladado)', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa',
   'Trasladado del miércoles 03/11.', true),
  ('feriado-2027-11-02', date '2027-11-02', null, 'Día de los Difuntos', 'feriado_nacional', '07:00', '13:00', false, 5, 'rotativa', null, true),
  ('feriado-2027-12-06', date '2027-12-06', null, 'Fundación de Quito', 'feriado_local', '07:00', '13:00', false, 5, 'rotativa',
   'Feriado local previsto. No figura en el calendario nacional; confirmar con la ordenanza o decreto.', true),
  ('feriado-2027-12-25', date '2027-12-25', null, 'Navidad', 'cerrado', null, null, false, null, 'rotativa',
   'Sábado. La Navidad no se traslada. Cerrado por defecto; se puede cambiar desde Calendario laboral.', true)
on conflict (seed_key) do nothing;

-- Jornada individual de Juan Carlos Jerez (por su ID, sin tocar su ficha, rostro ni historial):
-- lunes a viernes no trabaja; sábado Rumicucho 07–13; domingo Pucará 08–12; ambos obligatorios.
insert into public.employee_day_schedules
  (employee_id, iso_dow, valid_from, works, branch_id, entry_time, exit_time, lunch_enabled, mandatory, notes)
select e.id, d.dow, (now() at time zone 'America/Guayaquil')::date,
       d.dow >= 6,
       case d.dow when 6 then (select id from public.branches where code = 'rumicucho')
                  when 7 then (select id from public.branches where code = 'pucara') end,
       case d.dow when 6 then time '07:00' when 7 then time '08:00' end,
       case d.dow when 6 then time '13:00' when 7 then time '12:00' end,
       false,
       d.dow >= 6,
       case when d.dow >= 6 then 'Asistencia obligatoria' else 'No trabaja este día' end
from public.employees e
cross join generate_series(1, 7) as d(dow)
where e.id = 'd712cb7f-ec4e-413c-b1f0-4e97852e6b92'
  and exists (select 1 from public.branches where code = 'rumicucho')
  and exists (select 1 from public.branches where code = 'pucara')
on conflict (employee_id, iso_dow, valid_from) do nothing;

notify pgrst, 'reload schema';
