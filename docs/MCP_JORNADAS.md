# MCP «JerezCons Asistencia Facial» y el calendario laboral v2

El código del servidor MCP **no está en este repositorio**. Este documento se basa en:

- las descripciones públicas de sus 4 herramientas;
- el esquema de la base de datos tras la migración `20261214000020_calendario_laboral.sql`.

Hay que revisar las secciones 3 y 4 contra el código real del MCP antes de aplicar la migración.

## 1. Tablas nuevas (solo lectura para el MCP)

| Tabla | Para qué | Campos clave |
|---|---|---|
| `branch_schedules` | Horario general por sucursal y día ISO (1 = lunes … 7 = domingo), con vigencia | `branch_id`, `iso_dow`, `valid_from`, `is_open`, `entry_time`, `exit_time`, `lunch_enabled`, `lunch_minutes`, `attendance_mode` (`obligatoria` / `rotativa` / `seleccionado`) |
| `work_calendar` | Feriados, jornadas especiales y cierres por fecha | `work_date`, `branch_id` (null = ambas), `name`, `day_kind` (`normal`, `feriado_nacional`, `feriado_local`, `especial`, `cerrado`), `entry_time`, `exit_time`, `lunch_enabled`, `lunch_minutes`, `tolerance_minutes`, `attendance_mode`, `notes`, `active` |
| `work_calendar_staff` | Personal seleccionado de un día del calendario | `calendar_id`, `employee_id` |
| `employee_day_schedules` | Jornada individual por trabajador y día ISO | `employee_id`, `iso_dow`, `valid_from`, `works`, `branch_id`, `entry_time`, `exit_time`, `lunch_enabled`, `lunch_minutes`, `mandatory`, `active` |
| `config_audit` | Historial de cambios (quién, cuándo, antes y después) | `table_name`, `row_id`, `action`, `old_data`, `new_data`, `changed_by`, `changed_at` |

Todas tienen RLS de administrador. Un MCP que use la llave de servicio las lee sin problema. Si usa un usuario sin permisos de administrador, **no verá filas** (no da error: devuelve vacío).

### Reglas para leerlas igual que el panel

- **Vigencia** (`branch_schedules` y `employee_day_schedules`): para una fecha D, usar la fila con mayor `valid_from <= D` de cada (sucursal o trabajador, día ISO). Si no hay ninguna, se aplica el horario de la ficha.
- **Calendario:** se ignoran las filas con `active = false`. Una fila de sucursal concreta tiene prioridad sobre la de ambas (`branch_id is null`).
- **Jerarquía:** cierre → personal seleccionado → calendario → individual → sucursal → ficha.

## 2. Consultas útiles

```sql
-- Jornada calendario de un rango (feriados y especiales activos)
select c.work_date, coalesce(b.name, 'Ambas') sucursal, c.name, c.day_kind, c.entry_time, c.exit_time,
       c.lunch_enabled, c.tolerance_minutes, c.attendance_mode
from public.work_calendar c left join public.branches b on b.id = c.branch_id
where c.active and c.work_date between $1 and $2
order by c.work_date;

-- Horario general vigente en una fecha
select distinct on (bs.branch_id, bs.iso_dow) b.name, bs.iso_dow, bs.is_open, bs.entry_time, bs.exit_time,
       bs.lunch_enabled, bs.attendance_mode
from public.branch_schedules bs join public.branches b on b.id = bs.branch_id
where bs.valid_from <= $1
order by bs.branch_id, bs.iso_dow, bs.valid_from desc;

-- Jornadas individuales vigentes
select distinct on (eds.employee_id, eds.iso_dow) e.full_name, eds.iso_dow, eds.works, b.name sucursal,
       eds.entry_time, eds.exit_time, eds.mandatory
from public.employee_day_schedules eds
join public.employees e on e.id = eds.employee_id
left join public.branches b on b.id = eds.branch_id
where eds.active and eds.valid_from <= $1
order by eds.employee_id, eds.iso_dow, eds.valid_from desc;
```

Función SQL disponible (solo `service_role`):

- `kiosk_day_rules(p_employee_id uuid, p_branch_id uuid, p_date date)` → `closed`, `authorized`, `lunch_enabled`, `reason`.
- Sirve para preguntas del tipo «¿X podía marcar en Pucará el domingo?».
- **No** calcula horas: para eso está el motor TypeScript (`src/lib/attendance/jornada.ts` + `calc.ts`).

## 3. Compatibilidad de las herramientas actuales

| Herramienta | ¿Sigue funcionando? | Qué puede quedar desactualizado |
|---|---|---|
| `listar_sucursales` | Sí, sin cambios | — |
| `consultar_asistencia` (marcaciones crudas) | Sí. No cambia `attendance_events` ni sus columnas. | Nada en los datos. Solo cambia la interpretación: un domingo en Pucará de alguien de Rumicucho (Juan Carlos) ahora es válido. |
| `consultar_reporte_diario` | Funciona, pero **puede dar resultados distintos al panel** | Su descripción dice «los sábados no hay almuerzo ni horas suplementarias». Eso sigue siendo cierto, pero ahora también hay domingos, feriados laborables (07–13 sin almuerzo) y jornadas especiales, con acumuladores propios. Además está limitado a Rumicucho. |
| `consultar_reporte_horas` | Funciona, pero **puede divergir del panel y del Excel** | Dice que «usa el cálculo del dashboard». Si es una copia propia del cálculo anterior: (1) cuenta horas de feriados y jornadas especiales como suplementarias L–V; (2) no excluye a Juan Carlos de lunes a viernes (le sumaría faltas u horas pendientes); (3) no aplica la tolerancia propia de cada día; (4) no sabe que Navidad está cerrada. Si importa `buildDailyReport` de este repositorio, basta con pasarle `jornadaConfig` (`loadJornadaConfig`). |

**Riesgo principal:** el MCP y el panel muestran saldos distintos para los mismos días en cuanto haya un feriado, una jornada especial o una jornada individual dentro del rango. Mientras la migración no se aplique, no hay diferencia: sin tablas, el panel calcula igual que antes.

## 4. Cambios recomendados en el MCP

1. Si el MCP reimplementa el cálculo, **reutilizar el motor** de este repositorio:
   - `loadJornadaConfig(db, {from, to})` en `src/lib/attendance/jornada-data.ts`;
   - pasar el resultado a `buildDailyReport(…, jornadaConfig)`;
   - totales con `summarizeByEmployee` / `reportTotals`.
2. Exponer los acumuladores nuevos de `ReportRow`:
   - **Tipo de día:** `dayCategory`, `weekdayCategory`, `dayKind`, `dayName`.
   - **Jornada:** `effectiveBranchId`, `mandatory`, `attendanceMode`, `jornadaSource`, `scheduledExit`.
   - **Horas:** `ordinaryMinutes`, `saturdayMinutes`, `sundayMinutes`, `holidayMinutes`, `realWorkedMinutes`.
   - **Novedades:** `earlyExitMinutes`, `absent`.
   - **Totales por trabajador** (`summarizeByEmployee`): `ordinaryMinutes`, `saturdayMinutes`, `sundayMinutes`, `holidayMinutes`, `realWorkedMinutes`, `earlyExitMinutes`, `justifiedAbsences`, `unjustifiedAbsences`, `incompleteDays`, `sundaysWorked`.
3. Herramienta nueva sugerida: `consultar_calendario_laboral(fecha_inicio, fecha_fin, sucursal?)`, con la primera consulta de la sección 2.
4. Actualizar las descripciones de `consultar_reporte_diario` y `consultar_reporte_horas`:
   - quitar «solo Rumicucho» si se amplía a Pucará;
   - mencionar los domingos y feriados;
   - aclarar que las suplementarias son solo de lunes a viernes ordinarios.
5. Probar con fechas fijas tras activar la migración: un sábado, un domingo en Pucará, el 25/12 (cerrado) y un feriado laborable. Los totales deben coincidir con la hoja «Resumen general» del Excel para el mismo rango.

## 5. Qué no se pudo verificar

- **El código del MCP:** no está en este repositorio.
- **Sus respuestas con la migración aplicada:** no hay ninguna base con la migración (no se aplicó en Supabase).
- **Lo comprobado:** el esquema, las consultas de la sección 2 (sobre PGlite) y que las tablas antiguas que usa el MCP (`attendance_events`, `employees`, `branches`, `settings`, `tolerance_periods`, `annulled_days`) no cambian de columnas.
