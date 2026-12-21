-- Interruptor de la limpieza automática de fotos (miniaturas de marcaciones e
-- intentos fallidos). Solo agrega una columna; no modifica datos existentes.
-- true = la limpieza diaria borra las fotos con más de evidence_retention_days.
alter table public.settings
  add column if not exists evidence_cleanup_enabled boolean not null default true;

comment on column public.settings.evidence_cleanup_enabled is
  'Limpieza diaria automática de miniaturas más antiguas que evidence_retention_days.';
