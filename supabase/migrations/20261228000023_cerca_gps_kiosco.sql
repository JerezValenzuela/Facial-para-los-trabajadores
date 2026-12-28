-- =============================================================================
-- JerezCons Asistencia · 0023 · Marcar solo cerca de las ferreterías (GPS)
--
-- 100 % ADITIVA: dos columnas nuevas en branches y dos tablas nuevas. No modifica
-- ni borra datos y no reemplaza ninguna función; la versión anterior de la
-- aplicación sigue funcionando con esta base.
--
-- Interruptor (surte efecto en ~15 s, sin volver a publicar):
--   update public.kiosk_geofence set mode = 'medir',    updated_at = now();  -- solo registra
--   update public.kiosk_geofence set mode = 'bloquear', updated_at = now();  -- exige estar cerca
--   update public.kiosk_geofence set mode = 'apagado',  updated_at = now();  -- ignora la ubicación
--
-- El punto de cada ferretería (branches.latitude / longitude) se carga aparte.
-- Reversión: supabase/manual/revertir_cerca_gps.sql
-- =============================================================================

alter table public.branches
  add column latitude  double precision check (latitude between -90 and 90),
  add column longitude double precision check (longitude between -180 and 180);

create table public.kiosk_geofence (
  id             smallint primary key default 1 check (id = 1),
  mode           text not null default 'medir' check (mode in ('apagado', 'medir', 'bloquear')),
  radius_m       integer not null default 100 check (radius_m between 20 and 2000),
  max_accuracy_m integer not null default 50 check (max_accuracy_m between 10 and 5000),
  updated_at     timestamptz not null default now()
);
insert into public.kiosk_geofence (id) values (1);
alter table public.kiosk_geofence enable row level security;
revoke all on public.kiosk_geofence from anon, authenticated;

-- Lo que reporta cada computadora del kiosco (para medir antes de bloquear).
create table public.kiosk_locations (
  id                bigint generated always as identity primary key,
  created_at        timestamptz not null default now(),
  route             text not null,
  branch_id         uuid references public.branches (id) on delete set null,
  nearest_branch_id uuid references public.branches (id) on delete set null,
  ip                inet,
  user_agent        text,
  geo_status        text not null,
  latitude          double precision,
  longitude         double precision,
  accuracy_m        double precision,
  age_s             double precision,
  distance_m        double precision,
  verdict           text not null,
  mode              text not null,
  allowed           boolean not null
);
create index kiosk_locations_created_idx on public.kiosk_locations (created_at desc);
create index kiosk_locations_branch_idx on public.kiosk_locations (branch_id);
create index kiosk_locations_nearest_idx on public.kiosk_locations (nearest_branch_id);
alter table public.kiosk_locations enable row level security;
revoke all on public.kiosk_locations from anon, authenticated;
