-- ============================================================================
-- REVERSIÓN de la migración 20261224000022_pin_respaldo.sql
-- Ejecutar A MANO en el SQL Editor de Supabase SOLO si hay que volver atrás.
--
-- NO borra nada: ni marcaciones, fotos, empleados, rostros ni los PIN guardados.
--
-- Orden recomendado:
--   1.º En Vercel, volver al despliegue anterior (Instant Rollback). Con eso basta en
--       la mayoría de los casos: la versión anterior funciona con esta base sin cambios.
--   2.º Solo si además se quiere apagar en la base, ejecutar el Nivel 1.
--
-- Nivel 1 (sin borrar nada): quita los disparadores y funciones nuevas y RENOMBRA las
--   tablas nuevas a *_respaldo. El kiosco vuelve a reconocer con kiosk_match_face.
--   Las columnas identification_method / identification_reason se conservan: son el
--   historial de cómo se identificó cada marcación.
--   Los rostros registrados con autorización se conservan. OJO: con la regla anterior, dos
--   personas parecidas de la misma sucursal saldrán casi siempre como «ambiguas». Si se
--   revierte de forma definitiva, hay que decidir qué hacer con esas personas.
-- Para volver a activar: renombrar las tablas a su nombre original y volver a ejecutar las
--   secciones 4 (solo la función y los disparadores) a 8 de la migración.
-- ============================================================================
begin;

drop trigger if exists attendance_events_identification on public.attendance_events;
drop trigger if exists permissions_identification on public.permissions;
drop function if exists public.set_identification_method();

drop function if exists public.kiosk_identify_face(extensions.vector, jsonb, integer, uuid, uuid[]);
drop function if exists public.kiosk_pin_status(uuid);
drop function if exists public.kiosk_pin_take_attempt(uuid, inet, text);
drop function if exists public.kiosk_pin_settle(uuid, uuid, text);
drop function if exists public.kiosk_pin_complete(uuid, inet, text, text, text, text);
drop function if exists public.kiosk_pin_cancel(uuid, inet, text);
drop function if exists public.admin_pin_store(uuid, uuid, text, text[], text);
drop function if exists public.admin_pin_branch_hashes(uuid);
drop function if exists public.admin_pin_set_enabled(uuid, boolean, uuid);
drop function if exists public.admin_pin_start_setup(uuid, uuid, text, integer);
drop function if exists public.admin_pin_reset(uuid, uuid);
drop function if exists public.admin_pin_unlock(uuid, uuid);
drop function if exists public.admin_pin_overview();
drop function if exists public.pin_admin_guard(uuid, uuid);
drop function if exists public.admin_enroll_face_authorized(uuid, jsonb, real[], uuid[]);
drop function if exists public.admin_face_similar_candidates(uuid, jsonb);

alter table if exists public.kiosk_pin_sessions rename to kiosk_pin_sessions_respaldo;
alter table if exists public.employee_pins rename to employee_pins_respaldo;
alter table if exists public.face_similarity_authorizations rename to face_similarity_authorizations_respaldo;

notify pgrst, 'reload schema';
commit;

-- Nivel 2 (OPCIONAL, borra datos: solo cuando ya no se necesiten). Quitar los comentarios:
-- drop table public.kiosk_pin_sessions_respaldo;
-- drop table public.employee_pins_respaldo;
-- drop table public.face_similarity_authorizations_respaldo;
