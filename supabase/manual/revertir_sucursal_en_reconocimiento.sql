-- ============================================================================
-- RESPALDO / REVERSIÓN de la migración 0019 (reconocimiento por sucursal).
-- Copia EXACTA de las funciones tal como estaban en producción el 2026-11-30
-- (obtenidas con pg_get_functiondef). Ejecutar a mano en el SQL Editor de
-- Supabase SOLO si hay que volver atrás. No toca datos.
-- ============================================================================

-- 1) Quita las funciones nuevas / con la firma nueva
drop function if exists public.kiosk_match_face(extensions.vector, integer, uuid);
drop function if exists public.admin_face_other_branch_lookalike(uuid);

-- 2) kiosk_match_face original (compara contra TODOS los empleados)
CREATE OR REPLACE FUNCTION public.kiosk_match_face(p_descriptor extensions.vector, p_limit integer DEFAULT 3)
 RETURNS TABLE(employee_id uuid, full_name text, branch_id uuid, distance real)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.id, e.full_name, e.branch_id,
         min(extensions.l2_distance(ft.descriptor, p_descriptor))::real as distance
  from public.face_templates ft
  join public.employees e on e.id = ft.employee_id
  where e.active
    and e.consent_at is not null
    and e.consent_revoked_at is null
  group by e.id, e.full_name, e.branch_id
  order by distance asc
  limit greatest(1, least(p_limit, 10));
$function$;
revoke all on function public.kiosk_match_face(extensions.vector, integer) from public, anon, authenticated;
grant execute on function public.kiosk_match_face(extensions.vector, integer) to service_role;

-- 3) admin_enroll_face original (duplicados contra TODOS los empleados)
CREATE OR REPLACE FUNCTION public.admin_enroll_face(p_employee_id uuid, p_descriptors jsonb, p_scores real[] DEFAULT NULL::real[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_count     integer;
  v_threshold real;
  v_vec       extensions.vector(128);
  v_dup_name  text;
  v_dup_dist  real;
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
-- Permisos originales: authenticated y service_role (la función verifica is_admin()).
