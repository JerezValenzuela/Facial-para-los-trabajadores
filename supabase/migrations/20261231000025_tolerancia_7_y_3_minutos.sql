-- ============================================================================
-- Tolerancia de ENTRADA (pedido del dueño): 7 minutos el 1, 2 y 3 de enero de 2027
-- y 3 minutos desde el 04/01/2027. Reemplaza los 3 minutos desde el 01/01.
-- Los días anteriores conservan la suya (5). La del almuerzo sigue en 5.
-- Vale para todas las sucursales. No toca settings, marcaciones ni empleados.
-- ============================================================================
insert into public.tolerance_periods (starts_on, entry_tolerance_minutes, lunch_tolerance_minutes)
values (date '2027-01-01', 7, 5),
       (date '2027-01-04', 3, 5)
on conflict (starts_on) do update
  set entry_tolerance_minutes = excluded.entry_tolerance_minutes,
      lunch_tolerance_minutes = excluded.lunch_tolerance_minutes;
