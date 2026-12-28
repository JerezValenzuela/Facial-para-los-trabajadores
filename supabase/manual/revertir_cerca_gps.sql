-- ============================================================================
-- REVERSIÓN de la migración 20261228000023_cerca_gps_kiosco.sql
-- Para apagar el bloqueo NO hace falta revertir nada:
--   update public.kiosk_geofence set mode = 'medir', updated_at = now();
--
-- Si aun así se quiere quitar todo: primero, en Vercel, volver al despliegue
-- anterior; después ejecutar lo siguiente (borra solo las lecturas de ubicación
-- y los puntos de las ferreterías, nunca marcaciones ni empleados).
-- ============================================================================
begin;
drop table if exists public.kiosk_locations;
drop table if exists public.kiosk_geofence;
alter table public.branches drop column if exists latitude, drop column if exists longitude;
commit;
