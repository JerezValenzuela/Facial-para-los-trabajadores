-- =============================================================================
-- JerezCons Asistencia · 0022 · PIN de respaldo y rostros parecidos
--
-- 100 % ADITIVA: solo tablas, columnas con valor por defecto, funciones y triggers
-- nuevos. No modifica ni borra datos, y NO reemplaza ninguna función existente:
--   · kiosk_match_face, kiosk_register_attendance, kiosk_register_permission,
--     admin_enroll_face y cleanup_kiosk_data quedan como están.
-- Funciona con o sin la migración 0020 (calendario laboral), en cualquier orden, y
-- la versión anterior de la aplicación sigue funcionando con esta base.
-- Todos los trabajadores empiezan con el PIN DESHABILITADO (sin fila en employee_pins).
-- Reversión: supabase/manual/revertir_pin_respaldo.sql
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) PIN por trabajador. El PIN nunca se guarda: solo su hash (scrypt con sal
--    individual + clave secreta que vive en el servidor web, no aquí).
-- ---------------------------------------------------------------------------
create table public.employee_pins (
  employee_id     uuid primary key references public.employees (id) on delete cascade,
  enabled         boolean not null default false,
  pin_hash        text check (pin_hash is null or pin_hash like 'scrypt$%'),
  pin_set_at      timestamptz,
  reset_at        timestamptz,
  -- Intentos incorrectos consecutivos y bloqueo temporal (solo afecta al PIN, no al rostro).
  failed_attempts smallint not null default 0 check (failed_attempts between 0 and 3),
  locked_until    timestamptz,
  -- Autorización de un solo uso para que el trabajador cree su PIN (se guarda su SHA-256).
  setup_hash      text,
  setup_expires_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid references auth.users (id) on delete set null
);
create index employee_pins_updated_by_idx on public.employee_pins (updated_by);
create trigger employee_pins_updated_at before update on public.employee_pins
  for each row execute function public.set_updated_at();
alter table public.employee_pins enable row level security;
-- Ni el navegador del administrador puede leer esta tabla: solo el servidor.
revoke all on public.employee_pins from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) Parejas de rostros parecidos que un administrador confirmó como personas diferentes.
-- ---------------------------------------------------------------------------
create table public.face_similarity_authorizations (
  id            uuid primary key default gen_random_uuid(),
  employee_a    uuid not null references public.employees (id) on delete cascade,
  employee_b    uuid not null references public.employees (id) on delete cascade,
  distance      real not null,
  threshold     real not null,
  authorized_by uuid references auth.users (id) on delete set null,
  authorized_at timestamptz not null default now(),
  constraint face_similarity_pair_order check (employee_a < employee_b),
  constraint face_similarity_pair_unique unique (employee_a, employee_b)
);
create index face_similarity_b_idx on public.face_similarity_authorizations (employee_b);
create index face_similarity_by_idx on public.face_similarity_authorizations (authorized_by);
alter table public.face_similarity_authorizations enable row level security;
revoke all on public.face_similarity_authorizations from anon, authenticated;
grant select, insert, update on public.face_similarity_authorizations to authenticated;
create policy face_similarity_admin_select on public.face_similarity_authorizations
  for select to authenticated using ((select public.is_admin()));
create policy face_similarity_admin_insert on public.face_similarity_authorizations
  for insert to authenticated with check ((select public.is_admin()) and authorized_by = (select auth.uid()));
create policy face_similarity_admin_update on public.face_similarity_authorizations
  for update to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()) and authorized_by = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 3) Sesión de confirmación en el kiosco (dura segundos). Se borra sola junto con
--    su reto en la limpieza que ya existe (cleanup_kiosk_data, 2 días).
-- ---------------------------------------------------------------------------
create table public.kiosk_pin_sessions (
  id                   uuid primary key default gen_random_uuid(),
  challenge_id         uuid not null unique references public.kiosk_challenges (id) on delete cascade,
  branch_id            uuid references public.branches (id) on delete cascade,
  ip                   inet not null,
  user_agent           text,
  -- Personas entre las que el rostro quedó ambiguo (la más cercana primero) y su distancia.
  candidate_ids        uuid[] not null check (cardinality(candidate_ids) between 1 and 10),
  candidate_distances  real[] not null,
  reason               text not null default 'coincidencia_ambigua',
  -- Rostro de ESTA sesión, para comprobar que sigue siendo la misma persona. Se vacía al cerrar.
  descriptor           extensions.vector(128),
  refined_at           timestamptz,
  attempts             smallint not null default 0 check (attempts between 0 and 3),
  verified_employee_id uuid references public.employees (id) on delete cascade,
  verified_at          timestamptz,
  photo_sha256         text unique,
  completed_at         timestamptz,
  closed_at            timestamptz,
  created_at           timestamptz not null default now(),
  expires_at           timestamptz not null,
  check (cardinality(candidate_ids) = cardinality(candidate_distances))
);
create index kiosk_pin_sessions_branch_idx on public.kiosk_pin_sessions (branch_id);
create index kiosk_pin_sessions_verified_idx on public.kiosk_pin_sessions (verified_employee_id);
alter table public.kiosk_pin_sessions enable row level security;
revoke all on public.kiosk_pin_sessions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4) Método de identificación en retos, marcaciones y permisos.
--    Los registros anteriores quedan en NULL: no se inventa el dato.
-- ---------------------------------------------------------------------------
alter table public.kiosk_challenges
  add column identification_method text not null default 'facial'
    check (identification_method in ('facial', 'pin_foto')),
  add column identification_reason text;
alter table public.attendance_events
  add column identification_method text check (identification_method in ('facial', 'pin_foto')),
  add column identification_reason text;
alter table public.permissions
  add column identification_method text check (identification_method in ('facial', 'pin_foto')),
  add column identification_reason text;
comment on column public.attendance_events.identification_method is
  'facial | pin_foto. NULL = marcación anterior a la migración 0022 (no se registraba).';

-- Copia el método desde el reto y EXIGE la foto y la sesión verificada cuando fue con PIN.
create or replace function public.set_identification_method()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_method text;
  v_reason text;
begin
  if new.challenge_id is null then
    return new;
  end if;
  select c.identification_method, c.identification_reason into v_method, v_reason
  from public.kiosk_challenges c where c.id = new.challenge_id;
  if not found then
    return new;
  end if;
  if v_method = 'pin_foto' then
    if new.evidence_path is null then
      raise exception 'FOTO_REQUERIDA' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.kiosk_pin_sessions s
      where s.challenge_id = new.challenge_id
        and s.verified_employee_id = new.employee_id
        and s.completed_at is not null
    ) then
      raise exception 'TICKET_INVALIDO' using errcode = 'P0001';
    end if;
  end if;
  new.identification_method := v_method;
  new.identification_reason := v_reason;
  return new;
end;
$$;
revoke all on function public.set_identification_method() from public, anon, authenticated;
create trigger attendance_events_identification before insert on public.attendance_events
  for each row execute function public.set_identification_method();
create trigger permissions_identification before insert on public.permissions
  for each row execute function public.set_identification_method();

-- ---------------------------------------------------------------------------
-- 5) Reconocimiento con detalle: la MISMA distancia que kiosk_match_face, más
--    · la distancia de cada fotograma,
--    · con qué otras personas se confunde (plantillas a menos del umbral, o pareja autorizada),
--    · si su PIN está listo o bloqueado.
-- ---------------------------------------------------------------------------
create or replace function public.kiosk_identify_face(
  p_descriptor extensions.vector(128),
  p_frames jsonb default '[]'::jsonb,
  p_limit integer default 3,
  p_branch_id uuid default null,
  p_extra_employee_ids uuid[] default '{}'::uuid[]
)
returns table (
  employee_id uuid,
  full_name text,
  branch_id uuid,
  distance real,
  frame_distances real[],
  similar_to uuid[],
  pin_ready boolean,
  pin_locked boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with th as (select s.face_match_threshold t from public.settings s where s.id = 1),
  scope as (
    select e.id, e.full_name, e.branch_id,
           min(extensions.l2_distance(ft.descriptor, p_descriptor))::real d
    from public.face_templates ft
    join public.employees e on e.id = ft.employee_id
    where e.active
      and e.consent_at is not null
      and e.consent_revoked_at is null
      and (p_branch_id is null or e.branch_id = p_branch_id
           or e.id = any (coalesce(p_extra_employee_ids, '{}'::uuid[])))
    group by e.id, e.full_name, e.branch_id
  ),
  near as (select s.id from scope s, th where s.d < th.t),
  -- Parejas parecidas: solo se buscan para quienes quedaron bajo el umbral (1 o 2 personas).
  pairs as (
    select n.id a, o.id b
    from near n
    join scope o on o.id <> n.id
    where exists (
        select 1 from public.face_similarity_authorizations f
        where f.employee_a = least(n.id, o.id) and f.employee_b = greatest(n.id, o.id))
      or exists (
        select 1 from public.face_templates x
        join public.face_templates y on y.employee_id = o.id
        cross join th
        where x.employee_id = n.id and extensions.l2_distance(x.descriptor, y.descriptor) < th.t)
  ),
  picked as (
    (select s.id from scope s order by s.d asc limit greatest(1, least(p_limit, 10)))
    union select b from pairs
  ),
  frames as (
    select f.ord, (select (array_agg(v.x::real order by v.o))::extensions.vector(128)
                   from jsonb_array_elements_text(f.vec) with ordinality v(x, o)) vec
    from jsonb_array_elements(coalesce(p_frames, '[]'::jsonb)) with ordinality f(vec, ord)
  )
  select s.id, s.full_name, s.branch_id, s.d,
         coalesce((select array_agg(q.d order by q.ord) from (
            select fr.ord, min(extensions.l2_distance(ft.descriptor, fr.vec))::real d
            from frames fr join public.face_templates ft on ft.employee_id = s.id
            group by fr.ord) q), '{}'::real[]),
         coalesce((select array_agg(distinct u.id) from (
            select p.b id from pairs p where p.a = s.id
            union all select p.a from pairs p where p.b = s.id) u), '{}'::uuid[]),
         coalesce(ep.enabled and ep.pin_hash is not null
                  and (ep.locked_until is null or ep.locked_until <= now()), false),
         coalesce(ep.enabled and ep.pin_hash is not null and ep.locked_until > now(), false)
  from picked k
  join scope s on s.id = k.id
  left join public.employee_pins ep on ep.employee_id = s.id
  order by s.d asc;
$$;
revoke all on function public.kiosk_identify_face(extensions.vector, jsonb, integer, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.kiosk_identify_face(extensions.vector, jsonb, integer, uuid, uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 6) Kiosco: intento de PIN en dos pasos. Primero se RESERVA el intento (atómico:
--    peticiones en paralelo no pueden pasar de 3) y después se registra el resultado.
-- ---------------------------------------------------------------------------
create or replace function public.kiosk_pin_take_attempt(p_session_id uuid, p_ip inet, p_user_agent text)
returns table (employee_id uuid, pin_hash text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_s public.kiosk_pin_sessions%rowtype;
begin
  select * into v_s from public.kiosk_pin_sessions s where s.id = p_session_id for update;
  if not found or v_s.closed_at is not null or v_s.verified_at is not null
     or v_s.ip is distinct from p_ip or v_s.user_agent is distinct from p_user_agent then
    raise exception 'PIN_SESION_INVALIDA' using errcode = 'P0001';
  end if;
  if v_s.expires_at <= now() then
    raise exception 'PIN_SESION_VENCIDA' using errcode = 'P0001';
  end if;
  if v_s.attempts >= 3 then
    raise exception 'PIN_BLOQUEADO' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.employee_pins p join public.employees e on e.id = p.employee_id
    where p.employee_id = any (v_s.candidate_ids) and p.enabled and p.pin_hash is not null and e.active
  ) then
    raise exception 'PIN_NO_DISPONIBLE' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.employee_pins p join public.employees e on e.id = p.employee_id
    where p.employee_id = any (v_s.candidate_ids) and p.enabled and p.pin_hash is not null and e.active
      and (p.locked_until is null or p.locked_until <= now())
  ) then
    raise exception 'PIN_BLOQUEADO' using errcode = 'P0001';
  end if;
  update public.kiosk_pin_sessions s set attempts = s.attempts + 1 where s.id = v_s.id;
  return query
    select p.employee_id, p.pin_hash
    from public.employee_pins p
    join public.employees e on e.id = p.employee_id
    where p.employee_id = any (v_s.candidate_ids)
      and p.enabled and p.pin_hash is not null and e.active
      and e.consent_at is not null and e.consent_revoked_at is null
      and (p.locked_until is null or p.locked_until <= now());
end;
$$;

-- ¿Algún candidato de la sesión puede confirmar con PIN ahora? listo | bloqueado | ninguno
create or replace function public.kiosk_pin_status(p_session_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
      when bool_or(p.locked_until is null or p.locked_until <= now()) then 'listo'
      when count(p.employee_id) > 0 then 'bloqueado'
      else 'ninguno' end
  from public.kiosk_pin_sessions s
  join public.employee_pins p on p.employee_id = any (s.candidate_ids) and p.enabled and p.pin_hash is not null
  join public.employees e on e.id = p.employee_id and e.active
  where s.id = p_session_id;
$$;

-- Resultado del intento. p_employee_id = dueño del PIN correcto, o NULL si fue incorrecto.
-- Incorrecto: cuenta para los candidatos de ESTA sesión con PIN (nunca para toda la sucursal);
-- al tercero seguido, su PIN se bloquea 5 minutos. Su reconocimiento facial no se afecta.
create or replace function public.kiosk_pin_settle(p_session_id uuid, p_employee_id uuid default null, p_pin_hash text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max  constant integer := 3;
  c_lock constant interval := interval '5 minutes';
  v_s    public.kiosk_pin_sessions%rowtype;
  v_free integer;
  v_worst integer;
begin
  select * into v_s from public.kiosk_pin_sessions s where s.id = p_session_id for update;
  if not found or v_s.closed_at is not null or v_s.verified_at is not null or v_s.attempts < 1 then
    raise exception 'PIN_SESION_INVALIDA' using errcode = 'P0001';
  end if;

  if p_employee_id is not null then
    if not (p_employee_id = any (v_s.candidate_ids)) then
      raise exception 'PIN_SESION_INVALIDA' using errcode = 'P0001';
    end if;
    -- El PIN pudo cambiarse, desactivarse o bloquearse mientras se verificaba.
    update public.employee_pins p
       set failed_attempts = 0, locked_until = null
     where p.employee_id = p_employee_id and p.enabled and p.pin_hash = p_pin_hash
       and (p.locked_until is null or p.locked_until <= now());
    if not found then
      raise exception 'PIN_NO_DISPONIBLE' using errcode = 'P0001';
    end if;
    update public.kiosk_pin_sessions s
       set verified_employee_id = p_employee_id, verified_at = now(),
           expires_at = greatest(s.expires_at, now() + interval '45 seconds')
     where s.id = v_s.id;
    return jsonb_build_object('ok', true);
  end if;

  update public.employee_pins p
     set failed_attempts = case when p.failed_attempts + 1 >= c_max then 0 else p.failed_attempts + 1 end,
         locked_until    = case when p.failed_attempts + 1 >= c_max then now() + c_lock else null end
   where p.employee_id = any (v_s.candidate_ids) and p.enabled and p.pin_hash is not null
     and (p.locked_until is null or p.locked_until <= now());

  select count(*), max(p.failed_attempts) into v_free, v_worst
  from public.employee_pins p
  where p.employee_id = any (v_s.candidate_ids) and p.enabled and p.pin_hash is not null
    and (p.locked_until is null or p.locked_until <= now());

  if v_free = 0 or v_s.attempts >= c_max then
    update public.kiosk_pin_sessions s set closed_at = now(), descriptor = null where s.id = v_s.id;
    return jsonb_build_object('ok', false, 'restantes', 0, 'bloqueado', v_free = 0);
  end if;
  return jsonb_build_object('ok', false, 'bloqueado', false,
                            'restantes', least(c_max - v_s.attempts, c_max - coalesce(v_worst, 0)));
end;
$$;

-- PIN correcto + foto guardada → el reto queda identificado (mismo ticket de siempre).
create or replace function public.kiosk_pin_complete(
  p_session_id uuid, p_ip inet, p_user_agent text,
  p_evidence_path text, p_scene_path text, p_photo_sha256 text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s  public.kiosk_pin_sessions%rowtype;
  v_ch uuid;
begin
  if p_evidence_path is null or p_scene_path is null or p_photo_sha256 is null then
    raise exception 'FOTO_REQUERIDA' using errcode = 'P0001';
  end if;
  select * into v_s from public.kiosk_pin_sessions s where s.id = p_session_id for update;
  if not found or v_s.closed_at is not null or v_s.completed_at is not null or v_s.verified_employee_id is null
     or v_s.ip is distinct from p_ip or v_s.user_agent is distinct from p_user_agent then
    raise exception 'PIN_SESION_INVALIDA' using errcode = 'P0001';
  end if;
  if v_s.expires_at <= now() then
    raise exception 'PIN_SESION_VENCIDA' using errcode = 'P0001';
  end if;
  -- Si el administrador desactivó, cambió o restableció el PIN entre tanto, ya no vale.
  if not exists (
    select 1 from public.employee_pins p join public.employees e on e.id = p.employee_id
    where p.employee_id = v_s.verified_employee_id and p.enabled and p.pin_hash is not null
      and p.pin_set_at <= v_s.verified_at and e.active
  ) then
    raise exception 'PIN_NO_DISPONIBLE' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.kiosk_pin_sessions s where s.photo_sha256 = p_photo_sha256) then
    raise exception 'FOTO_REPETIDA' using errcode = 'P0001';
  end if;

  update public.kiosk_challenges c
     set employee_id = v_s.verified_employee_id,
         match_distance = v_s.candidate_distances[array_position(v_s.candidate_ids, v_s.verified_employee_id)],
         identified_at = now(),
         evidence_path = p_evidence_path,
         scene_path = p_scene_path,
         branch_id = coalesce(v_s.branch_id, c.branch_id),
         identification_method = 'pin_foto',
         identification_reason = v_s.reason
   where c.id = v_s.challenge_id and c.identified_at is null and c.marked_at is null
  returning c.id into v_ch;
  if v_ch is null then
    raise exception 'TICKET_USADO' using errcode = 'P0001';
  end if;
  update public.kiosk_pin_sessions s
     set completed_at = now(), photo_sha256 = p_photo_sha256, descriptor = null
   where s.id = v_s.id;
  return v_ch;
end;
$$;

-- Cancelar / abandonar: cierra la sesión. Si ya había foto pero no se marcó nada, anula
-- el ticket y devuelve las rutas para que el servidor borre esas fotos (no quedan huérfanas).
create or replace function public.kiosk_pin_cancel(p_session_id uuid, p_ip inet, p_user_agent text)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s     public.kiosk_pin_sessions%rowtype;
  v_paths text[] := '{}';
begin
  select * into v_s from public.kiosk_pin_sessions s
   where s.id = p_session_id and s.ip = p_ip and s.user_agent is not distinct from p_user_agent for update;
  if not found or v_s.closed_at is not null then
    return v_paths;
  end if;
  if v_s.completed_at is not null then
    select array_remove(array[c.evidence_path, c.scene_path], null) into v_paths
      from public.kiosk_challenges c
     where c.id = v_s.challenge_id and c.marked_at is null and c.identification_method = 'pin_foto' for update;
    if not found then
      return '{}'; -- ya se usó para marcar: la foto pertenece a la marcación
    end if;
    update public.kiosk_challenges c
       set identified_at = null, employee_id = null, evidence_path = null, scene_path = null
     where c.id = v_s.challenge_id;
  end if;
  update public.kiosk_pin_sessions s set closed_at = now(), descriptor = null where s.id = v_s.id;
  return coalesce(v_paths, '{}');
end;
$$;

-- ---------------------------------------------------------------------------
-- 7) Panel: administración del PIN. Las llama solo el servidor, después de validar la
--    sesión; además cada función vuelve a exigir que el actor sea administrador activo.
--    La auditoría guarda quién, cuándo y qué. Nunca el PIN ni su hash.
-- ---------------------------------------------------------------------------
create or replace function public.pin_admin_guard(p_actor uuid, p_employee uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_actor is null or not exists (select 1 from public.admin_users a where a.user_id = p_actor and a.active) then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_employee) then
    raise exception 'EMPLEADO_NO_EXISTE' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.admin_pin_set_enabled(p_employee_id uuid, p_enabled boolean, p_actor_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was  boolean;
  v_hash boolean;
begin
  perform public.pin_admin_guard(p_actor_id, p_employee_id);
  select p.enabled into v_was from public.employee_pins p where p.employee_id = p_employee_id for update;
  -- Al desactivar se conserva el hash: reactivar devuelve el mismo PIN.
  insert into public.employee_pins as p (employee_id, enabled, updated_by)
  values (p_employee_id, p_enabled, p_actor_id)
  on conflict (employee_id) do update
    set enabled = excluded.enabled, updated_by = excluded.updated_by,
        setup_hash = null, setup_expires_at = null, failed_attempts = 0, locked_until = null
  returning p.pin_hash is not null into v_hash;
  if coalesce(v_was, false) is distinct from p_enabled then
    insert into public.audit_log (actor_id, action, entity, entity_id, details)
    values (p_actor_id, case when p_enabled then 'activar_pin' else 'desactivar_pin' end, 'employee', p_employee_id::text,
            jsonb_build_object('tenia_pin', v_hash));
  end if;
  return v_hash;
end;
$$;

-- Autoriza al trabajador a crear su PIN: permiso de un solo uso y con vencimiento.
create or replace function public.admin_pin_start_setup(p_employee_id uuid, p_actor_id uuid, p_setup_hash text, p_ttl_seconds integer default 600)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exp timestamptz;
begin
  perform public.pin_admin_guard(p_actor_id, p_employee_id);
  update public.employee_pins p
     set setup_hash = p_setup_hash,
         setup_expires_at = now() + make_interval(secs => greatest(60, least(p_ttl_seconds, 900))),
         updated_by = p_actor_id
   where p.employee_id = p_employee_id and p.enabled and p.pin_hash is null
  returning p.setup_expires_at into v_exp;
  if v_exp is null then
    -- Con un PIN vigente hay que restablecerlo primero: nunca se sobrescribe solo.
    raise exception 'PIN_YA_CONFIGURADO' using errcode = 'P0001';
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id)
  values (p_actor_id, 'autorizar_creacion_pin', 'employee', p_employee_id::text);
  return v_exp;
end;
$$;

-- Hashes de los demás trabajadores de la sucursal (activos o no, con PIN activo o conservado).
create or replace function public.admin_pin_branch_hashes(p_employee_id uuid)
returns table (employee_id uuid, pin_hash text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.employee_id, p.pin_hash
  from public.employee_pins p
  join public.employees e on e.id = p.employee_id
  where p.pin_hash is not null and p.employee_id <> p_employee_id
    and e.branch_id = (select x.branch_id from public.employees x where x.id = p_employee_id)
  order by p.employee_id;
$$;

-- Guarda el PIN (ya convertido en hash).
--   p_setup_hash con valor → lo crea el trabajador: exige la autorización vigente y la consume.
--   p_setup_hash NULL      → lo cambia el administrador directamente.
-- p_checked = hashes contra los que se comprobó que no estuviera repetido. Si otro PIN de la
-- sucursal cambió mientras tanto, se rechaza y el servidor vuelve a comprobar.
create or replace function public.admin_pin_store(
  p_employee_id uuid, p_actor_id uuid, p_pin_hash text, p_checked text[], p_setup_hash text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch uuid;
  v_row    public.employee_pins%rowtype;
begin
  perform public.pin_admin_guard(p_actor_id, p_employee_id);
  if p_pin_hash is null or p_pin_hash not like 'scrypt$%' then
    raise exception 'DATOS_INVALIDOS' using errcode = 'P0001';
  end if;
  select e.branch_id into v_branch from public.employees e where e.id = p_employee_id;
  -- Una escritura de PIN a la vez por sucursal.
  perform pg_advisory_xact_lock(hashtextextended('jc-pin:' || v_branch::text, 0));
  if (select coalesce(array_agg(h.pin_hash order by h.pin_hash), '{}') from public.admin_pin_branch_hashes(p_employee_id) h)
     is distinct from (select coalesce(array_agg(x order by x), '{}') from unnest(coalesce(p_checked, '{}')) x) then
    raise exception 'PIN_CONCURRENTE' using errcode = 'P0001';
  end if;

  select * into v_row from public.employee_pins p where p.employee_id = p_employee_id for update;
  if not found or not v_row.enabled then
    raise exception 'PIN_DESHABILITADO' using errcode = 'P0001';
  end if;
  if p_setup_hash is not null and
     (v_row.setup_hash is distinct from p_setup_hash or v_row.setup_expires_at is null
      or v_row.setup_expires_at <= now() or v_row.pin_hash is not null) then
    raise exception 'PIN_AUTORIZACION_INVALIDA' using errcode = 'P0001';
  end if;

  update public.employee_pins p
     set pin_hash = p_pin_hash, pin_set_at = now(), failed_attempts = 0, locked_until = null,
         setup_hash = null, setup_expires_at = null, updated_by = p_actor_id
   where p.employee_id = p_employee_id;
  insert into public.audit_log (actor_id, action, entity, entity_id, details)
  values (p_actor_id, case when p_setup_hash is not null then 'crear_pin' else 'cambiar_pin' end, 'employee', p_employee_id::text,
          jsonb_build_object('origen', case when p_setup_hash is not null then 'trabajador_supervisado' else 'administrador' end));
end;
$$;

-- Invalida el PIN actual de inmediato; el trabajador deberá crear uno nuevo.
create or replace function public.admin_pin_reset(p_employee_id uuid, p_actor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.pin_admin_guard(p_actor_id, p_employee_id);
  update public.employee_pins p
     set pin_hash = null, pin_set_at = null, reset_at = now(), failed_attempts = 0, locked_until = null,
         setup_hash = null, setup_expires_at = null, updated_by = p_actor_id
   where p.employee_id = p_employee_id;
  if not found then
    raise exception 'PIN_DESHABILITADO' using errcode = 'P0001';
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id)
  values (p_actor_id, 'restablecer_pin', 'employee', p_employee_id::text);
end;
$$;

create or replace function public.admin_pin_unlock(p_employee_id uuid, p_actor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.pin_admin_guard(p_actor_id, p_employee_id);
  update public.employee_pins p set failed_attempts = 0, locked_until = null, updated_by = p_actor_id
   where p.employee_id = p_employee_id;
  insert into public.audit_log (actor_id, action, entity, entity_id)
  values (p_actor_id, 'desbloquear_pin', 'employee', p_employee_id::text);
end;
$$;

-- Vista general para el panel. Nunca devuelve el hash: solo si existe o no.
create or replace function public.admin_pin_overview()
returns table (
  employee_id uuid, full_name text, branch_id uuid, branch_name text, "position" text, active boolean,
  has_consent boolean, templates integer, pin_enabled boolean, pin_configured boolean,
  pin_set_at timestamptz, locked_until timestamptz, last_photo text, similar_names text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.full_name, e.branch_id, b.name, e.position, e.active,
         e.consent_at is not null and e.consent_revoked_at is null,
         (select count(*)::integer from public.face_templates ft where ft.employee_id = e.id),
         coalesce(p.enabled, false), p.pin_hash is not null, p.pin_set_at,
         case when p.locked_until > now() then p.locked_until end,
         (select a.evidence_path from public.attendance_events a
           where a.employee_id = e.id and a.evidence_path is not null order by a.occurred_at desc limit 1),
         coalesce((select array_agg(o.full_name order by o.full_name)
           from public.face_similarity_authorizations f
           join public.employees o on o.id = case when f.employee_a = e.id then f.employee_b else f.employee_a end
          where e.id in (f.employee_a, f.employee_b)), '{}'::text[])
  from public.employees e
  join public.branches b on b.id = e.branch_id
  left join public.employee_pins p on p.employee_id = e.id
  order by e.full_name;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'kiosk_pin_status(uuid)', 'kiosk_pin_take_attempt(uuid, inet, text)', 'kiosk_pin_settle(uuid, uuid, text)',
    'kiosk_pin_complete(uuid, inet, text, text, text, text)', 'kiosk_pin_cancel(uuid, inet, text)',
    'pin_admin_guard(uuid, uuid)', 'admin_pin_set_enabled(uuid, boolean, uuid)',
    'admin_pin_start_setup(uuid, uuid, text, integer)', 'admin_pin_branch_hashes(uuid)',
    'admin_pin_store(uuid, uuid, text, text[], text)', 'admin_pin_reset(uuid, uuid)',
    'admin_pin_unlock(uuid, uuid)', 'admin_pin_overview()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 8) Registro del rostro: a quién se parece y guardado autorizado.
--    Se ejecutan con los permisos del administrador (RLS), como admin_enroll_face.
-- ---------------------------------------------------------------------------
create or replace function public.admin_face_similar_candidates(p_employee_id uuid, p_descriptors jsonb)
returns table (employee_id uuid, full_name text, branch_name text, distance real, threshold real, authorized_at timestamptz)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  return query
    with s as (
      select (select (array_agg(v.x::real order by v.o))::extensions.vector(128)
              from jsonb_array_elements_text(q.vec) with ordinality v(x, o)) vec
      from jsonb_array_elements(p_descriptors) q(vec)
    )
    select e.id, e.full_name, b.name, min(extensions.l2_distance(ft.descriptor, s.vec))::real d, st.face_match_threshold,
           (select f.authorized_at from public.face_similarity_authorizations f
             where f.employee_a = least(e.id, p_employee_id) and f.employee_b = greatest(e.id, p_employee_id))
    from s
    cross join public.face_templates ft
    join public.employees e on e.id = ft.employee_id
    join public.branches b on b.id = e.branch_id
    join public.employees me on me.id = p_employee_id
    join public.settings st on st.id = 1
    where e.id <> p_employee_id and e.active and e.branch_id = me.branch_id
    group by e.id, e.full_name, b.name, st.face_match_threshold
    having min(extensions.l2_distance(ft.descriptor, s.vec)) < st.face_match_threshold
    order by d asc;
end;
$$;
revoke all on function public.admin_face_similar_candidates(uuid, jsonb) from public, anon;
grant execute on function public.admin_face_similar_candidates(uuid, jsonb) to authenticated, service_role;

-- Igual que admin_enroll_face, pero acepta parecerse SOLO a las personas que el administrador
-- confirmó como diferentes (p_different_from). Cualquier otro parecido se sigue rechazando.
create or replace function public.admin_enroll_face_authorized(
  p_employee_id uuid, p_descriptors jsonb, p_scores real[], p_different_from uuid[]
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count   integer;
  v_other   text;
  v_similar jsonb;
  v_thr     real;
  i         integer;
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
  for i in 0 .. v_count - 1 loop
    if jsonb_typeof(p_descriptors -> i) <> 'array' or jsonb_array_length(p_descriptors -> i) <> 128 then
      raise exception 'DATOS_INVALIDOS' using errcode = 'P0001';
    end if;
  end loop;
  if not exists (
    select 1 from public.employees e
    where e.id = p_employee_id and e.active and e.consent_at is not null and e.consent_revoked_at is null
  ) then
    raise exception 'SIN_CONSENTIMIENTO' using errcode = 'P0001';
  end if;

  select s.face_match_threshold into v_thr from public.settings s where s.id = 1;
  select c.full_name into v_other from public.admin_face_similar_candidates(p_employee_id, p_descriptors) c
   where not (c.employee_id = any (coalesce(p_different_from, '{}'))) limit 1;
  if found then
    raise exception 'CARA_DUPLICADA' using errcode = 'P0001', detail = v_other;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('empleado', c.employee_id, 'distancia', round(c.distance::numeric, 3))), '[]'::jsonb)
    into v_similar from public.admin_face_similar_candidates(p_employee_id, p_descriptors) c;

  delete from public.face_templates ft where ft.employee_id = p_employee_id;
  insert into public.face_templates (employee_id, descriptor, detection_score, created_by)
  select p_employee_id,
         (select (array_agg(v.x::real order by v.o))::extensions.vector(128)
          from jsonb_array_elements_text(q.vec) with ordinality v(x, o)),
         p_scores[q.ord], auth.uid()
  from jsonb_array_elements(p_descriptors) with ordinality q(vec, ord);
  update public.employees set biometric_deleted_at = null where id = p_employee_id;

  insert into public.face_similarity_authorizations (employee_a, employee_b, distance, threshold, authorized_by)
  select least(p_employee_id, (x ->> 'empleado')::uuid), greatest(p_employee_id, (x ->> 'empleado')::uuid),
         (x ->> 'distancia')::real, v_thr, auth.uid()
  from jsonb_array_elements(v_similar) x
  on conflict (employee_a, employee_b) do update
    set distance = excluded.distance, threshold = excluded.threshold,
        authorized_by = excluded.authorized_by, authorized_at = now();

  insert into public.audit_log (actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'enrolar_rostro', 'employee', p_employee_id::text, jsonb_build_object('muestras', v_count));
  if jsonb_array_length(v_similar) > 0 then
    insert into public.audit_log (actor_id, action, entity, entity_id, details)
    values (auth.uid(), 'autorizar_rostro_similar', 'employee', p_employee_id::text,
            jsonb_build_object('personas_diferentes_de', v_similar, 'umbral', v_thr));
  end if;
  return v_count;
end;
$$;
revoke all on function public.admin_enroll_face_authorized(uuid, jsonb, real[], uuid[]) from public, anon;
grant execute on function public.admin_enroll_face_authorized(uuid, jsonb, real[], uuid[]) to authenticated, service_role;

notify pgrst, 'reload schema';
