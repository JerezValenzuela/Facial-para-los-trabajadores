# PIN de respaldo y rostros parecidos

El rostro sigue siendo el método principal. El PIN (con foto obligatoria) solo aparece cuando la cámara no puede distinguir entre personas parecidas. Todos los trabajadores empiezan con el PIN **deshabilitado**.

## Estado

| | |
|---|---|
| Rama | `feature/pin-respaldo` (sin fusionar) |
| Migración | `supabase/migrations/20261224000022_pin_respaldo.sql`: aditiva, **no aplicada en producción** |
| Variable nueva | `PIN_PEPPER` (32+ caracteres). Si falta o es corta, solo se apaga el PIN |
| Dependencia nueva | `sharp` como dependencia directa (ya venía con Next.js, misma versión) |
| Reversión | `supabase/manual/revertir_pin_respaldo.sql` |

La migración no depende de la 0020 (calendario laboral, tampoco aplicada): funciona con o sin ella y en cualquier orden. No reemplaza ninguna función existente.

## Cómo decide quién es (`src/lib/face/decision.ts`)

El navegador calcula un vector de 128 números por fotograma (`@vladmandic/face-api`). Postgres mide la distancia a las muestras registradas de cada trabajador **de la sucursal** (la menor de sus 5 muestras). Menor distancia = más parecido. Umbral: 0,50 (Configuración; no se cambió).

1. **Regla general**, para quien no se parece a nadie de su sucursal: nadie bajo 0,50 → desconocido; una persona → es ella; dos o más → la más cercana, solo si les gana por 0,10 o más en el promedio **y en cada fotograma**; si no, ambiguo. (Hasta el 30/12/2026, dos o más era siempre ambiguo.)
2. **Regla estricta**, entre personas parecidas (muestras a menos de 0,50 entre sí, o pareja autorizada por un administrador): esa misma ventaja se exige siempre, aunque la otra persona haya quedado sobre 0,50.
3. Si queda ambiguo y son parecidas o alguna tiene PIN, el kiosco toma 3 capturas más (1–2 s). Se acepta solo si son claras por sí mismas y señalan a la misma persona que las primeras.
4. Si sigue ambiguo: PIN si algún candidato lo tiene; si no, rechazo. Nunca se asigna a nadie por descarte.

**De dónde sale 0,10.** Medido el 24/12/2026 con las 65 muestras reales (13 trabajadores), comparando cada muestra con las demás de su dueño y con las de otros:

- En las 4 parejas a menos de 0,50 (todas de sucursales distintas), la persona correcta ganó siempre por 0,105 o más (40 de 40). Con la regla anterior, 16 de esas 40 se habrían rechazado por ambiguas.
- En las 780 comparaciones, ninguna muestra quedó más cerca de otra persona que de su dueño (margen mínimo +0,031).

Si una pareja real es más parecida que las medidas, el efecto es pedir más veces el PIN, no confundirlas.

## Flujo en el kiosco

```
/api/kiosk/identify o /frontal
   ├─ claro ─────────────► botones de siempre ─► /api/kiosk/mark
   ├─ desconocido ───────► rechazo de siempre
   └─ ambiguo ─► /pin/refine (3 capturas) ─┬─ claro ─► botones de siempre
                                           ├─ sin PIN posible ─► rechazo
                                           └─ /pin/verify ─► /pin/photo ─► botones de siempre ─► /mark
/pin/cancel: cancelar, irse o inactividad (20 s). Borra la foto si no se usó.
```

- La sesión dura 90 s y está ligada a los candidatos, la IP, el navegador y la sucursal. El navegador solo recibe un identificador: ni nombres ni distancias.
- La marcación usa el mismo ticket y la misma función de siempre (`kiosk_register_attendance`): orden, espera entre marcaciones, calendario, sucursal y hora del servidor no cambian.
- Un trigger en `attendance_events` y `permissions` copia el método y **rechaza** una marcación con PIN sin foto o sin sesión verificada.
- Un kiosco con la versión anterior abierta sigue funcionando; ve el mensaje de ambigüedad de siempre hasta que se recargue la página.

## Seguridad del PIN

- Nunca se guarda ni se registra. En la base hay `scrypt(HMAC(PIN_PEPPER, trabajador + PIN), sal individual)`. Un PIN de 4 dígitos tiene solo 10.000 combinaciones; la clave del servidor es lo que hace inútil un robo de la base.
- `employee_pins` y `kiosk_pin_sessions` no son legibles desde el navegador, ni siquiera para el administrador.
- Intentos: 3 por sesión (reserva atómica, también en paralelo) y 3 seguidos por candidato → 5 min de pausa **solo** para el PIN de esos candidatos. Su rostro sigue funcionando. Además, 12 peticiones por minuto por conexión.
- PIN único por sucursal, contando los desactivados. Si tras un cambio de sucursal dos candidatos coincidieran en el PIN, se rechaza.
- Cada acción del panel valida la sesión en el servidor y la base vuelve a exigir un administrador activo.
- Auditoría (`audit_log`): `autorizar_rostro_similar`, `activar_pin`, `desactivar_pin`, `autorizar_creacion_pin`, `crear_pin`, `cambiar_pin`, `restablecer_pin`, `desbloquear_pin`. Los intentos fallidos aparecen en «Intentos fallidos» (`pin_incorrecto`, `pin_bloqueado_5_min`).

**Límite conocido (ya existía):** el rostro se analiza en el navegador del kiosco. El servidor comprueba que la foto sea una imagen real, nueva y que el rostro enviado sea el de la misma persona, pero no vuelve a detectar el rostro dentro de la foto.

## Fotos

Se guardan en el bucket privado `evidencias`, carpeta `eventos/AAAA-MM-DD/`, igual que las demás. Por eso la limpieza que ya existe las cubre sin cambios: `/api/cron/limpieza`, diaria a las 03:15, plazo e interruptor de Configuración (hoy 90 días). La marcación y su método se conservan. La foto del PIN es obligatoria aunque la evidencia facial esté apagada.

## Publicar en producción

1. Hacer un respaldo nuevo: `node scripts/respaldo-local.mjs "<carpeta fuera del repositorio>"`.
2. `npm run crear-clave-pin` y pegar la clave en Vercel como `PIN_PEPPER` (entorno Production, tipo Secret).
3. Fuera del horario de marcación, aplicar la migración 0022.
4. Fusionar la rama en `main` (Vercel despliega solo).
5. Recargar `/marcar` en los computadores de Pucará y Rumicucho.
6. Hacer las pruebas con personas reales (abajo) antes de activar más PIN.

El orden 3 ↔ 4 no es crítico: la aplicación nueva funciona sin la migración (con el PIN apagado) y la anterior funciona con ella.

### Revertir

1. Vercel → Deployments → despliegue anterior → *Instant Rollback*. Normalmente basta.
2. Opcional: `supabase/manual/revertir_pin_respaldo.sql`. No borra nada: quita funciones y triggers y renombra las tablas nuevas a `*_respaldo`.

## Pruebas

```powershell
npm test                 # unidad, base de datos y rutas (PGlite en memoria)
npm run test:e2e:pin     # kiosco y panel en Chrome, con base local y cámara simulada
npx playwright test      # E2E anteriores (modo demostración)
```

`tests/db/supabase-local.ts` es un Supabase de pruebas local: ejecuta el SQL y RLS reales; simula el transporte, el inicio de sesión y los archivos. Nunca se conecta a producción.

Con un respaldo a mano, `RESPALDO_DIR=<carpeta>/base-de-datos npx vitest run tests/db/respaldo.test.ts` comprueba que se puede restaurar y que la decisión para los trabajadores actuales es idéntica a la anterior.

### Pendientes con personas y cámaras reales

- [ ] Registrar a la nueva trabajadora en Pucará y anotar la diferencia que muestra la advertencia.
- [ ] Cada una mira la cámara 10 veces, a distintas horas: anotar cuántas la reconoce sola, cuántas pide PIN y si **alguna vez** saluda con el nombre de la otra (debe ser 0).
- [ ] Una de ellas escribe el PIN de la otra: la foto debe quedar en el panel.
- [ ] Desconectar la cámara a mitad del PIN.
- [ ] Repetir en Rumicucho con dos personas cualesquiera (verificación con giros).
- [ ] Un trabajador sin PIN marca entrada, almuerzo, regreso y salida como siempre.
