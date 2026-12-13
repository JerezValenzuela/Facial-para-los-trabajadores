# Calendario laboral v2: jornadas, feriados y acumuladores

Rama: `feature/calendario-laboral-v2`. Migración: `supabase/migrations/20261214000020_calendario_laboral.sql`.
Reversión: `supabase/manual/revertir_calendario_laboral.sql`.

> **Estado:** la migración **no se ha aplicado** en Supabase (ni en producción ni en otra base).
> Todo se probó con datos simulados: PGlite en memoria, modo demostración y pruebas automáticas.

## 1. Qué cambia

| Área | Antes | Ahora |
|---|---|---|
| Horario | Uno por trabajador (ficha) | Horario por sucursal y día, con fecha de vigencia. La ficha queda como respaldo. |
| Feriados | Anulación manual por día | Calendario laboral (feriado nacional o local, jornada especial, día cerrado), por sucursal o para ambas |
| Fines de semana | Sábado sin almuerzo | Sábado 07–13. Domingo: Pucará 08–12 rotativo y Rumicucho cerrado |
| Jornadas individuales | — | Por trabajador, día y sucursal (Juan Carlos: sábado en Rumicucho y domingo en Pucará, obligatorios) |
| Acumuladores | Horas totales y suplementarias | Ordinarias, suplementarias L–V, sábados, domingos, feriados, atrasos, exceso de almuerzo y salidas anticipadas. Cada día cuenta en un solo acumulador. |
| Kiosco | Marca en su sucursal | Además bloquea la entrada si la sucursal está cerrada o si el trabajador no está autorizado ahí ese día. La regla se aplica en la base de datos, no en el navegador. |
| Excel | 2 hojas | 6 hojas: Resumen general, Marcaciones detalladas, Horas suplementarias, Sábados, Domingos y Feriados |
| Panel | Filtros de fecha, sucursal y empleado | Además filtra por tipo de jornada y por estado (incompletas, atrasos, ausencias). También hay KPIs por acumulador. |

### Jerarquía (la misma en TypeScript y en SQL)

1. Cierre explícito en el calendario (día cerrado).
2. Excepción de fecha y trabajador (personal seleccionado de un día del calendario).
3. Día del calendario (feriado o jornada especial).
4. Jornada individual recurrente (`employee_day_schedules`).
5. Horario general de la sucursal (`branch_schedules`).
6. Sin nada aplicable: **cálculo anterior exacto** (horario de la ficha).

- El motor está en `src/lib/attendance/jornada.ts` (`resolveJornada`).
- Su espejo para el kiosco es la función SQL `kiosk_day_rules`.
- La prueba `tests/db/migracion-calendario.test.ts` compara ambos para 6 fechas, 3 trabajadores y 2 sucursales.

### Sin efecto retroactivo

- `branch_schedules` y la jornada de Juan Carlos rigen **desde el día en que se aplica la migración** (`valid_from` = fecha de Ecuador).
- Los días anteriores se calculan como siempre.
- El feriado del 07/12/2026 se carga **inactivo**. Activarlo cambia los resultados de ese día.

## 2. Activación (en este orden)

1. **Revisar** la rama y la vista previa (sección 6).
2. **Publicar el código primero.** Funciona sin la migración: el cargador (`src/lib/attendance/jornada-data.ts`) trata las tablas ausentes como «sin configuración». Así el panel, el Excel y el kiosco siguen igual que hoy.
3. **Respaldo:** en Supabase, Database → Backups (o exportar las funciones `kiosk_match_face` y `kiosk_register_attendance` con `pg_get_functiondef`).
4. **Aplicar la migración** en el SQL Editor:
   - Pegar el contenido de `20261214000020_calendario_laboral.sql` y ejecutarlo una vez. Es idempotente en la precarga.
   - *No borra ni modifica* tablas, columnas, marcaciones, rostros, usuarios ni empleados existentes. Solo agrega tablas, funciones, políticas y un disparador de auditoría en `tolerance_periods`, y reemplaza dos funciones del kiosco por versiones compatibles.
5. **Verificar** en el SQL Editor:
   ```sql
   select count(*) from public.branch_schedules;            -- 14
   select iso_dow, works, branch_id from public.employee_day_schedules
    where employee_id = 'd712cb7f-ec4e-413c-b1f0-4e97852e6b92' order by iso_dow;  -- L–V no, sáb Rumicucho, dom Pucará
   select work_date, name, day_kind, active from public.work_calendar order by work_date limit 5;
   ```
6. En el panel, **Calendario laboral** debe dejar de mostrar «pendiente de activar». Revisa los feriados precargados y confírmalos.
7. Si no se publica el código primero, el kiosco antiguo no reconoce a Juan Carlos en Pucará el domingo. Tampoco muestra los mensajes nuevos de sucursal cerrada o no autorizada.

## 3. Reversión

`supabase/manual/revertir_calendario_laboral.sql`, ejecutado a mano en el SQL Editor:

- Devuelve `kiosk_match_face` y `kiosk_register_attendance` a la versión anterior. Son copias exactas de las migraciones 0019 y 0015.
- Quita `kiosk_day_rules` y el disparador de auditoría de `tolerance_periods`.
- **Renombra** las tablas nuevas a `*_respaldo`, sin borrar la configuración. La aplicación las da por inexistentes y vuelve al cálculo anterior **sin cambiar código**.
- El nivel 2 (borrar las tablas de respaldo) está comentado y es irreversible.

Probado en PGlite: después de revertir, el kiosco vuelve a marcar, el cierre del calendario deja de aplicarse, la configuración queda en `*_respaldo` y la tolerancia sigue editable.

Para revertir solo el código, basta con no fusionar la rama o volver a publicar `main`. La migración sigue siendo compatible con el código anterior: el nuevo parámetro `p_extra_employee_ids` tiene valor por defecto.

## 4. Seguridad

- **Las tablas nuevas tienen RLS:**
  - `branch_schedules`, `work_calendar`, `work_calendar_staff` y `employee_day_schedules` solo son visibles y editables por administradores (`is_admin()`).
  - `config_audit` solo se puede leer. Nadie escribe en ella directamente: lo hace el disparador.
  - `anon` y `authenticated` sin permisos explícitos.
- **El kiosco no confía en el cliente:**
  - El servidor (con la llave de servicio, nunca en el navegador) decide la jornada.
  - `kiosk_register_attendance` vuelve a comprobarla en la base de datos (`SUCURSAL_CERRADA`, `SUCURSAL_NO_AUTORIZADA`, almuerzo no permitido → `FUERA_DE_ORDEN`).
  - El navegador no envía ni puede alterar horarios, sucursal autorizada, obligatoriedad ni almuerzo.
- **Las funciones del kiosco** (`kiosk_day_rules`, `kiosk_match_face`, `kiosk_register_attendance`) solo las ejecuta `service_role`.
- **Las acciones del panel** (`src/app/dashboard/calendario/actions.ts`) exigen sesión de administrador (`requireAdminSession`), validan con zod y detectan duplicados. La base de datos vuelve a validar con CHECKs, el índice único de fila activa y RLS.
- **Auditoría:**
  - Cada INSERT, UPDATE o DELETE de horarios, calendario, personal seleccionado, jornadas individuales y tolerancias queda en `config_audit` con quién, cuándo, antes y después.
  - `created_by` y `updated_by` se llenan solos.
- **El Excel:**
  - Protege contra inyección de fórmulas: el texto que empieza por `= + - @`, tabulación o retorno de carro se exporta con apóstrofo.
  - No exporta plantillas faciales ni cédulas.
- **El modo demostración** (`/demo`):
  - Nunca se activa en producción (`VERCEL_ENV=production` → apagado, aunque exista `DEMO_MODE`).
  - No lee ni escribe Supabase. Sus cambios viven en una cookie httpOnly limitada a `/demo`.

### Lo que PGlite NO prueba (diferencias con Supabase real)

PGlite es PostgreSQL en memoria. Las pruebas cubren SQL, RLS, roles y disparadores, pero:

- **Auth real:** `auth.uid()` y `auth.role()` son *stubs* que leen `request.jwt.claim.sub`. No hay JWT firmados, PostgREST ni la API de Supabase. Que el cliente del panel envíe el JWT correcto solo se verifica en un entorno Supabase.
- **Roles y permisos predeterminados:** los roles `anon`, `authenticated` y `service_role` se crean a mano. Los `default privileges` y los grants que Supabase pone por su cuenta pueden diferir. Conviene revisar los *advisors* de Supabase después de aplicar la migración.
- **Extensiones:** `pgvector` es la versión de PGlite (no la de Supabase). No se prueba `pg_cron` ni Realtime.
- **Zona horaria y hora:** usa la del proceso de pruebas.
- **Rendimiento e índices:** no son representativos.

**Recomendación:** antes de producción, aplicar la migración en una rama de Supabase (*branching*) o en un proyecto de pruebas, y repetir las verificaciones del punto 2.5. Esto puede tener costo: confírmalo antes.

## 5. Configuración de Juan Carlos Jerez

Está en `employee_day_schedules`, por ID (`d712cb7f-…`), y sirve para cualquier otro trabajador:

| Día | Trabaja | Sucursal | Horario | Obligatorio |
|---|---|---|---|---|
| Lunes a viernes | No | — | — | — (no genera faltas ni atrasos) |
| Sábado | Sí | Rumicucho | 07:00–13:00 sin almuerzo | Sí |
| Domingo | Sí | Pucará | 08:00–12:00 sin almuerzo | Sí |

- El kiosco de Pucará lo reconoce el domingo aunque su sucursal sea Rumicucho (`p_extra_employee_ids`).
- En el panel y el Excel, su marcación aparece en la **sucursal donde marcó** (`effectiveBranchId`).

## 6. Cómo probar sin tocar datos reales

- `npm run dev` y abrir `http://localhost:3000/demo` y `/demo/calendario`. Son datos simulados con la etiqueta «MODO DEMOSTRACIÓN».
- Pruebas:
  - `npx vitest run`: unitarias, motor, Excel y migración en PGlite.
  - `npx playwright test`: navegador de escritorio y Android, con el Chrome instalado.
- Vista previa en Vercel (si el proyecto crea *preview deployments* para ramas): `/demo` funciona porque `VERCEL_ENV=preview`.

## 7. Riesgos y pendientes

- **Feriados locales:** el 07/12 (Fundación de Quito) no figura en el calendario nacional. Hay que confirmarlo con la ordenanza.
- **Feriados futuros:** los de 2027 se precargaron según el calendario oficial 2025–2030. Si el Gobierno traslada alguno, hay que editarlo en el panel.
- **Tolerancia:** la de cada día del calendario (por ejemplo 0 en una jornada especial) tiene prioridad sobre la vigente por fecha. En Configuración, la tolerancia general se aplica «desde hoy».
- **Cambio de vigencia de horarios:** no hay una pantalla para cambiar `branch_schedules` ni las jornadas individuales; se ven en modo solo lectura en Calendario laboral. Cambiarlos requiere insertar filas con una nueva `valid_from` (SQL) o una pantalla futura.
- **MCP:** ver `docs/MCP_JORNADAS.md`. Las herramientas actuales no conocen el calendario.
- **No probado en real:** Supabase con RLS y Auth reales, el kiosco físico con cámara, el MCP en producción y la vista previa de Vercel (depende de la configuración del proyecto).
