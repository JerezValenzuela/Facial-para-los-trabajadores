-- ============================================================================
-- REVERSIÓN de la migración 20261214000020_calendario_laboral.sql
-- Ejecutar A MANO en el SQL Editor de Supabase SOLO si hay que volver atrás.
--
-- NO toca marcaciones, empleados, rostros, usuarios ni tolerancias existentes.
--
-- Nivel 1 (recomendado, sin borrar nada):
--   * Devuelve las funciones del kiosco a su versión anterior (migraciones
--     0015 y 0019): el kiosco vuelve a marcar como antes de esta migración.
--   * Quita kiosk_day_rules y el disparador de auditoría de tolerance_periods.
--   * RENOMBRA las tablas nuevas a *_respaldo. La aplicación las da por
--     inexistentes y calcula todo como antes (horario de la ficha), pero la
--     configuración y la auditoría se conservan por si se quiere volver.
-- Nivel 2 (opcional, al final y comentado): borrar las tablas de respaldo.
--
-- Después de ejecutar, la aplicación sigue funcionando sin cambios de código
-- (el cargador de jornadas tolera tablas ausentes). Para volver a activar:
-- renombrar las tablas a su nombre original y volver a ejecutar las secciones
-- 4–6 de la migración.
-- ============================================================================

begin;

-- 1) Auditoría sobre una tabla EXISTENTE (tolerance_periods): se quita el disparador.
drop trigger if exists tolerance_periods_audit on public.tolerance_periods;

-- 2) Reglas del día en la base de datos (solo la usaba el kiosco).
drop function if exists public.kiosk_day_rules(uuid, uuid, date);

-- 3) Reconocimiento: firma anterior (sin p_extra_employee_ids). Copia de la migración 0019.
drop function if exists public.kiosk_match_face(extensions.vector, integer, uuid, uuid[]);
create function public.kiosk_match_face(
  p_descriptor extensions.vector(128),
  p_limit integer default 3,
  p_branch_id uuid default null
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
    and (p_branch_id is null or e.branch_id = p_branch_id)
  group by e.id, e.full_name, e.branch_id
  order by distance asc
  limit greatest(1, least(p_limit, 10));
$$;
revoke all on function public.kiosk_match_face(extensions.vector, integer, uuid) from public, anon, authenticated;
grant execute on function public.kiosk_match_face(extensions.vector, integer, uuid) to service_role;

-- 4) Registro de marcaciones: versión anterior (sin bloqueo por sucursal cerrada
--    ni jornadas del calendario). Copia EXACTA de la migración 0015.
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
  -- ORDEN OBLIGATORIO (sin saltarse pasos):
  --   nada → Entrar · Entrar → Salir a almuerzo o Salir · Salir a almuerzo → solo
  --   Regresar · Regresar → Salir. Tras Entrar no hay almuerzo si hoy es su día
  --   sin almuerzo (ej. sábado) o si entró desde la hora de corte (12:30).
  if v_last = 'ENTRADA' then
    select (e.occurred_at at time zone 'America/Guayaquil')::time into v_entry
    from public.attendance_events e
    where e.employee_id = v_emp.id and e.work_date = v_today and e.event_type = 'ENTRADA';
    select s.no_lunch_after_time into v_cutoff from public.settings s where s.id = 1;
    v_lunch := not (extract(isodow from v_today)::smallint = any (v_emp.no_lunch_days))
               and not (v_cutoff is not null and v_entry is not null and v_entry >= v_cutoff);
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
    (v_emp.id, coalesce(v_ch.branch_id, v_emp.branch_id), p_event_type, p_ip,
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

-- 5) Tablas nuevas: se conservan con otro nombre (la app las ignora).
alter table if exists public.work_calendar_staff    rename to work_calendar_staff_respaldo;
alter table if exists public.work_calendar          rename to work_calendar_respaldo;
alter table if exists public.employee_day_schedules rename to employee_day_schedules_respaldo;
alter table if exists public.branch_schedules       rename to branch_schedules_respaldo;
alter table if exists public.config_audit           rename to config_audit_respaldo;

commit;

-- ----------------------------------------------------------------------------
-- Nivel 2 (OPCIONAL, IRREVERSIBLE): borra la configuración guardada.
-- Solo si ya no se necesita. Pide confirmación antes de ejecutarlo.
-- ----------------------------------------------------------------------------
-- begin;
-- drop table if exists public.work_calendar_staff_respaldo;
-- drop table if exists public.work_calendar_respaldo;
-- drop table if exists public.employee_day_schedules_respaldo;
-- drop table if exists public.branch_schedules_respaldo;
-- drop table if exists public.config_audit_respaldo;
-- drop function if exists public.config_audit_trigger();
-- drop function if exists public.config_touch();
-- commit;
