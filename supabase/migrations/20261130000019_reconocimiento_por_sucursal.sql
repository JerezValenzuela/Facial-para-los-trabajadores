-- ============================================================================
-- Reconocimiento por SUCURSAL (solo funciones; no toca datos).
--  1) kiosk_match_face: nuevo parámetro p_branch_id. Si viene, solo compara
--     contra empleados de esa sucursal (null = todos, como antes).
--  2) admin_enroll_face: la revisión de duplicados solo bloquea si el rostro
--     se parece a alguien de la MISMA sucursal.
--  3) admin_face_other_branch_lookalike: después de enrolar, avisa (sin
--     bloquear) si el rostro se parece a alguien de la OTRA sucursal.
-- Reversión: supabase/manual/revertir_sucursal_en_reconocimiento.sql
-- ============================================================================

-- 1) Reconocimiento al marcar
drop function if exists public.kiosk_match_face(extensions.vector, integer);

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

-- 2) Enrolamiento: duplicados solo dentro de la misma sucursal
create or replace function public.admin_enroll_face(p_employee_id uuid, p_descriptors jsonb, p_scores real[] default null::real[])
returns integer
language plpgsql
set search_path = ''
as $function$
declare
  v_count     integer;
  v_threshold real;
  v_vec       extensions.vector(128);
  v_dup_name  text;
  v_dup_dist  real;
  v_branch    uuid;
  i           integer;
begin
  if not public.is_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if p_descriptors is null or jsonb_typeof(p_descriptors) <> 'array' then
    raise exception 'DATOS_INVALIDOS' using errcode = 'P0001';
  end if;
  v_count := jsonb_array_length(p_descriptors);
  if v_count < 3 or v_count > 5 then
    raise exception 'MUESTRAS_INVALIDAS' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.employees e
    where e.id = p_employee_id and e.active
      and e.consent_at is not null and e.consent_revoked_at is null
  ) then
    raise exception 'SIN_CONSENTIMIENTO' using errcode = 'P0001';
  end if;

  select e.branch_id into v_branch from public.employees e where e.id = p_employee_id;
  select s.face_match_threshold into v_threshold from public.settings s where s.id = 1;

  delete from public.face_templates ft where ft.employee_id = p_employee_id;

  for i in 0 .. v_count - 1 loop
    if jsonb_typeof(p_descriptors -> i) <> 'array' or jsonb_array_length(p_descriptors -> i) <> 128 then
      raise exception 'DATOS_INVALIDOS' using errcode = 'P0001';
    end if;

    select (array_agg(t.x::real order by t.ord))::extensions.vector(128)
      into v_vec
    from jsonb_array_elements_text(p_descriptors -> i) with ordinality as t(x, ord);

    v_dup_name := null;
    v_dup_dist := null;
    select e.full_name, extensions.l2_distance(ft.descriptor, v_vec)::real
      into v_dup_name, v_dup_dist
    from public.face_templates ft
    join public.employees e on e.id = ft.employee_id
    where ft.employee_id <> p_employee_id and e.active
      and e.branch_id is not distinct from v_branch
    order by extensions.l2_distance(ft.descriptor, v_vec) asc
    limit 1;

    if v_dup_dist is not null and v_dup_dist < v_threshold then
      raise exception 'CARA_DUPLICADA' using errcode = 'P0001', detail = v_dup_name;
    end if;

    insert into public.face_templates (employee_id, descriptor, detection_score, created_by)
    values (p_employee_id, v_vec, p_scores[i + 1], auth.uid());
  end loop;

  update public.employees set biometric_deleted_at = null where id = p_employee_id;

  insert into public.audit_log (actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'enrolar_rostro', 'employee', p_employee_id::text,
          jsonb_build_object('muestras', v_count));
  return v_count;
end;
$function$;

-- 3) Aviso (no bloquea): ¿el rostro recién enrolado se parece a alguien de OTRA sucursal?
create or replace function public.admin_face_other_branch_lookalike(p_employee_id uuid)
returns table (full_name text, branch_name text, distance real)
language plpgsql
stable
set search_path = ''
as $function$
begin
  if not public.is_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  return query
    select o.full_name, b.name, min(extensions.l2_distance(mine.descriptor, other.descriptor))::real as d
    from public.face_templates mine
    join public.employees me on me.id = mine.employee_id
    join public.face_templates other on other.employee_id <> mine.employee_id
    join public.employees o on o.id = other.employee_id
    left join public.branches b on b.id = o.branch_id
    where mine.employee_id = p_employee_id
      and o.active
      and o.branch_id is distinct from me.branch_id
    group by o.id, o.full_name, b.name
    having min(extensions.l2_distance(mine.descriptor, other.descriptor))
           < (select s.face_match_threshold from public.settings s where s.id = 1)
    order by d asc
    limit 1;
end;
$function$;
revoke all on function public.admin_face_other_branch_lookalike(uuid) from public, anon;
grant execute on function public.admin_face_other_branch_lookalike(uuid) to authenticated, service_role;
