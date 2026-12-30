-- ============================================================================
-- Tolerancia de ENTRADA: 3 minutos desde el 01/01/2027 (pedido del dueño).
-- Los días anteriores conservan la suya (5). La del almuerzo sigue en 5.
-- No toca settings, marcaciones ni empleados.
-- ============================================================================
insert into public.tolerance_periods (starts_on, entry_tolerance_minutes, lunch_tolerance_minutes)
values (date '2027-01-01', 3, 5)
on conflict (starts_on) do update
  set entry_tolerance_minutes = excluded.entry_tolerance_minutes,
      lunch_tolerance_minutes = excluded.lunch_tolerance_minutes;
