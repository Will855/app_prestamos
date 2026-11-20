# PROMPT DE REPARACIÓN — RAMA A: ARQUITECTURA Y SISTEMA

> **Cómo usar este documento:** es un prompt ejecutable. Pégalo tal cual en la
> sesión de un agente con acceso al repositorio, o úsalo como checklist para
> ejecutarlo a mano. Está escrito para que quien lo ejecute no necesite
> contexto previo: todos los comandos, rutas y estados verificados están aquí.
>
> **Estado de partida:** commit `c40e989`. Batería adversarial: 30 pruebas,
> 0 vulnerabilidades, exit 1 si falla. Builds: PWA OK (403 KB / 104 KB gzip),
> backend `tsc` exit 0.

---

## CONTEXTO

**Proyecto:** Ubii Lending — plataforma de microcréditos para Venezuela.
Monorepo en `/home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev`.

| Componente | Ruta | Stack | Puerto |
|---|---|---|---|
| PWA (prestatario + prestamista) | `ubii-lending-pwa/` | React 19 + Vite 6 + Tailwind 3 + Dexie | 5173 dev |
| API REST | `backend/` | Express 4 + TypeScript + `pg` | 4000 |
| Base de datos | Supabase Postgres 17 (`petfhans-platform`) | 18 tablas `ubii_*` | 54322 |
| Auth | Supabase GoTrue (firma **ES256**) | | 54321 |
| Core contable | Frappe Lending + ERPNext (MariaDB) | Docker | 8000 |
| VM destino | `instabox-prestamos` (Debian 13, 16 GB) | SSH `-p 2222` | — |

**Dos contextos de usuario en la misma PWA**, decididos por el backend:
`ubii_profiles` = prestatario · `ubii_staff` = prestamista (roles `analyst`,
`supervisor`, `collector`, `admin`).

---

## OBJETIVO

Cerrar los problemas de **sistema y arquitectura** (serie A). Son problemas de
estructura, no de datos:angling la Rama B (bugs de lógica financiera) sobre
esta base es lo que evita rehacer trabajo.

**Criterio de éxito:** la Rama B puede ejecutarse sin fricción y el sistema es
desplegable en la VM sin intervención manual.

---

## ORDEN DE EJECUCIÓN

Las tareas tienen dependencias. **No empieces la siguiente antes de cerrar la
actual.** Cada tarea termina con su criterio de verificación.

---

### A1 — Separar la base de datos de Ubii de la app veterinaria ⛔ CRÍTICA

**Problema.** Ubii y la app veterinaria (`petfhans-platform`) comparten la
misma base: 18 tablas `ubii_*` + 65 tablas veterinarias. El backend conecta
como `postgres` (superusuario con BYPASSRLS) y puede escribir en `pets`,
`appointments`, `orders` sin restricción. Ya hubo un `PANIC` por disco
insuficiente (`No space left on device`) que tumbó la BD compartida; el disco
local está al 91%.

**Verificado:**
```
tablas_ubii = 18   tablas_vet = 65
ubii_profiles = 188 filas   pets = 30 filas
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
```

**Tarea.**
1. Crear un proyecto Supabase **exclusivo de Ubii** (`supabase init` o un
   stack nuevo en Docker con su propio Postgres 17).
2. Volcar solo el schema de Ubii del origen:
   ```bash
   docker exec supabase_db_petfhans-platform pg_dump -U postgres -d postgres \
     --schema=public --table='ubii_*' --data-only > /tmp/ubii_only.sql
   ```
3. Restaurar en la BD nueva + reaplicar las migraciones de `backend/scripts/`
   en orden (ver A7).
4. Crear en la VM un servicio `postgres` con su **propio volumen** (ya está en
   `docker-compose.yml` de `~/ubii`: `postgres-data`).
5. Apuntar `DATABASE_URL` del backend al Postgres de la VM. **El backend en la
   VM ya no debe tocar la BD local.**

**Criterio de verificación.** El backend en la VM corre contra su propio
Postgres; la BD veterinaria local queda intacta y sus tablas no aparecen en
`information_schema.tables` del Postgres de Ubii.

**Nota.** Este proyecto tiene 62 préstamos y 188 perfiles de prueba. Considera
limpiar los datos de prueba antes de producción (`backend/scripts/cleanup_dev_data.sql`).

---

### A2 — Una sola fuente de verdad para las reglas de negocio

**Problema.** La regla del interés por nivel está triplicada y **no coincide**:

| Ubicación | Interest por nivel |
|---|---|
| `ubii-lending-pwa/src/components/LoanSimulatorModal.tsx:61-63` | 0 / 3.5 / 2 / 1 % |
| RPC `request_ubii_loan_staff` | 0 / 3.5 / 2 / 1 % |
| RPC `request_ubii_loan` (2 sobrecargas) | **siempre 0.00** |

Verificado: `SELECT DISTINCT interest_rate FROM ubii_loans` → solo `0.00`
en las 62 filas. El cliente ve un cronograma con interés que nunca se cobra.

Además la PWA calcula el monto final de la cuota (`weeklyInstallment`) y las
RPC también: dos fuentes de verdad para el mismo número.

**Tarea.**
1. Crear **una tabla de reglas** (no constantes en código):
   ```sql
   CREATE TABLE public.ubii_lending_rules (
     id            VARCHAR(40) PRIMARY KEY,
     payload       JSONB NOT NULL,
     updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_by    UUID
   );
   -- filas: 'tier_interest', 'igtf_rate', 'term_limits', 'tier_limits'
   ```
2. Mover la matriz de niveles y la tasa de IGTF a esa tabla.
3. **Una sola RPC** `public.calculate_ubii_loan_terms(p_profile_id, p_amount, p_term_weeks)`
   que devuelva `{ interestRate, totalAmount, weeklyInstallment, installments[] }`.
   Ambas sobrecargas de `request_ubii_loan` y `request_ubii_loan_staff` la
   consumen. Eliminar las sobrecargas duplicadas (ver A7).
4. El simulador del PWA **deja de calcular**: pide el plan al backend con un
   endpoint `POST /api/loans/quote` y muestra lo que devuelve. El PWA nunca
   decide cuánto se cobra (esto ya lo pide `arquitectura/01_ARQUITECTURA_DEL_SISTEMA.md`:
   *"la PWA no calcula montos adeudados, no calcula intereses"*).

**Criterio de verificación.** `npm run build` en la PWA; el simulador muestra un
plan idéntico al que el backend graba; no queda `0.035` en el frontend.

---

### A3 — Conectar el módulo de personal: la cartera del prestamista

**Problema.** `ubii_loans.staff_id` está **siempre en NULL** (0 de 62
préstamos), pero `/staff/portfolio`, `/staff/loans` y `/staff/borrowers`
filtran por `staff_id`. La RPC del portfolio devuelve todo en cero:

```json
{"portfolio":{"totalLoans":0,"activeLoans":0,"overdueLoans":0,
  "disbursedAmount":0,"outstandingAmount":0,...},
 "today":{"disbursedToday":0,"collectedToday":0,...}}
```

El modo prestamista arranca siempre con cartera vacía: **la función está
escrita pero nunca alimentada.**

**Tarea.**
1. Definir la política de asignación:
   - Opción A: el préstamo se asigna al prestamista que lo origina (`staff_id`
     = actor). Requiere que `request_ubii_loan_staff` se use siempre.
   - Opción B: asignación por sucursal o por zona.
   Documentar la decisión en `arquitectura/`.
2. **Migrar los 62 préstamos existentes**: asignar `staff_id` a un prestamista
   por defecto para que la cartera sea visible desde el primer uso.
3. `request_ubii_loan_staff` es la **única** vía de originación de crédito en
   producción (la del prestamista). La del prestatario queda para el sandbox.
4. Verificar: `SELECT count(*) FROM ubii_loans WHERE staff_id IS NOT NULL` > 0 y
   el portfolio de un prestamista devuelve cifras coherentes con su cartera.

**Criterio de verificación.** Entrar como prestamista muestra su cartera con
saldo, morosidad y actividad real; los totales coinciden con un `SELECT`
manual sobre su `staff_id`.

---

### A4 — Aislamiento de la cache del service worker y limpieza al cerrar sesión

**Problema.** El SW cachea las respuestas de `/api/` **por URL, no por token**
(`caches.put(request, copy)`), y el backend **no envía `Vary: Authorization`**
(verificado: solo `Vary: Origin`). Consecuencia: si el usuario A consulta su
cartera y cierra sesión, el usuario B en el mismo dispositivo recibe **la
respuesta cacheada de A** — nombre, saldo, cartera.

Además `clearLocalData()` existe en `localDb.ts` pero **nadie lo llama**: al
cerrar sesión quedan la cola, la cartera y las notificaciones en el dispositivo.

**Tarea.**
1. En `public/sw.js`: **no cachear** respuestas que dependan del token. Dos
   opciones válidas:
   - Solo cachear rutas públicas (`/api/bcv/rate`) y dejar el resto a Dexie.
   - O usar una clave de cache por usuario: `cache.put(url + '#' + userId, ...)`
     leyendo el id del usuario de un mensaje del cliente.
   Recomendar la primera: el PWA ya tiene Dexie para el estado del prestamista.
2. `useUbiiAuth.handleLogout` debe llamar a `clearLocalData()` **antes** de
   `authService.logout()`.
3. El backend debe enviar `Vary: Authorization, Origin` en las respuestas con
   token (o `Cache-Control: no-store` en las que nunca deben cachearse).

**Criterio de verificación.** Con dos usuarios consecutivos en el mismo
navegador, el segundo NO ve datos del primero sin conexión.

---

### A5 — Endurecer CORS por entorno

**Problema.** En `backend/src/server.ts` el callback de CORS hace
`callback(null, true)` **en ambas ramas**; el `else` lleva el comentario
"Permissive in local development" pero no hay condición de entorno:

```ts
origin: (origin, callback) => {
  if (!origin || config.corsOrigin === '*' || ...) {
    callback(null, true);
  } else {
    callback(null, true); // Permissive in local development
  }
},
credentials: true,
```

Cualquier origen puede llamar a la API. `config.corsOrigin` sale de
`CORS_ORIGIN`, que en `backend/.env` es una lista — pero el `else` lo ignora.

**Tarea.** Que el `else` **rechace** (`callback(new Error(...))`) y que
`config.corsOrigin` nunca pueda ser `*` cuando `NODE_ENV=production`.

**Criterio de verificación.** Una petición con `Origin: https://evil.com` a
producción recibe CORS bloqueado; en desarrollo sigue funcionando.

---

### A6 — Cola offline: no reintentar errores no reintentables

**Problema.** `markFailed` marca la operación como `failed` cuando el error no
es reintentable (4xx), pero `getPendingOperations` vuelve a incluir los
`failed` mientras `attempts < MAX_ATTEMPTS`:

```ts
.filter((op) => op.status === 'failed' ? op.attempts < MAX_ATTEMPTS : op.nextAttemptAt <= now)
```

Un 403 (permiso denegado) se reintenta 5 veces con backoff.

**Tarea.** Añadir un campo `retryable: boolean` a `QueuedOperation`. El filtro
solo incluye operaciones con `retryable === true`. Un error no reintentable
pasa a estado `'failed'` definitivo y se muestra al usuario para que decida.

**Criterio de verificación.** Un 403 en la cola no genera reintentos; el
contador de intentos se queda en 1.

---

### A7 — Migraciones ordenadas y versionadas

**Problema.** Hay **7** migraciones SQL en `backend/scripts/` y
`deploy.sh migrate` solo lista **2**, sin orden. No hay tabla de versiones
aplicadas: ejecutar una migración dos veces, o en orden incorrecto, rompe el
despliegue. Ya pasó: las sobrecargas duplicadas de `approve_ubii_kyc`
(`uuid,text,uuid,integer` y `uuid,varchar,uuid,integer`) causeson
`Could not choose the best candidate function` y dejaban **la versión vieja,
sin guarda de idempotencia, ejecutándose**.

**Tarea.**
1. Crear la tabla de control:
   ```sql
   CREATE TABLE IF NOT EXISTS public.ubii_schema_migrations (
     version     VARCHAR(120) PRIMARY KEY,
     applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     checksum    VARCHAR(64)
   );
   ```
2. Renombrar las migraciones con prefijo de orden: `001_staff_module.sql`,
   `002_security_final.sql`, `003_kyc_image_limits.sql`, `004_kyc_idempotency.sql`,
   `005_binance_security.sql`, `006_staff_grants.sql`.
3. Un runner (`backend/scripts/migrate.sh`) que aplique en orden y registre la
   versión en `ubii_schema_migrations`, ejecutando cada una **una sola vez**.
4. `deploy.sh migrate` debe invocar ese runner, no una lista hardcodeada.
5. Auditar y eliminar **toda sobrecarga duplicada** de las RPC de Ubii.

**Criterio de verificación.** `migrate.sh` es idempotente (ejecutarlo 3 veces
no cambia nada) y `ubii_schema_migrations` lista las 6 aplicadas.

---

### A8 — Rate limiting

**Problema.** No hay `express-rate-limit`. El OTP tiene anti-fuerza-bruta en
base de datos (3 intentos, verificado en `verify_ubii_otp`), pero el resto de
la API no tiene límite: se pueden crear usuarios ilimitadamente vía
`/auth/v1/signup`, y los endpoints de pago se pueden spamear.

**Tarea.**
1. `npm i express-rate-limit` en `backend/`.
2. Límites recomendados:
   | Endpoint | Límite |
   |---|---|
   | `/api/payments/report` | 10 / hora / usuario |
   | `/api/loans/request` | 5 / hora / usuario |
   | `/api/staff/loans/disburse` | 20 / hora / prestamista |
   | `/api/p2p/transfer` | 10 / hora / usuario |
   | `/api/*` (global) | 300 / 15 min / IP |
3. El limitador debe usar el `profileId` del actor cuando exista, no solo la IP.
4. Respuesta `429` con el header `Retry-After`.

**Criterio de verificación.** El test de abuso devuelve 429 al superar el
límite y el contador vuelve a cero tras la ventana.

---

### A9 — Anti-replay de la nonce del webhook de Binance

**Problema.** El webhook de Binance valida la firma HMAC-SHA512 y una ventana
anti-replay de 5 minutos, pero **la nonce no se registra**: un payload
firmado puede reenviarse dentro de esa ventana. La idempotencia por
`merchant_trade_no` mitiga el caso común, pero no un replay sobre otra orden.

**Tarea.**
1. Tabla de nonces vistas:
   ```sql
   CREATE TABLE public.ubii_binance_nonces (
     nonce       VARCHAR(128) PRIMARY KEY,
     seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
   );
   ```
2. En `verifyWebhookSignature` (o en la ruta del webhook), insertar la nonce;
   si ya existe → `401`. La clave primaria da la atomicidad.
3. Limpieza: borrar nonces con más de 10 minutos (la ventana es de 5).

**Criterio de verificación.** Reenviar el mismo webhook dos veces devuelve
`401` en la segunda.

---

## CI (transversal — se activa al cerrar A7)

Hoy no existe `.github/workflows/`. La batería adversarial **ya sale con
código 1 si hay vulnerabilidades**, así que encaja directamente:

```yaml
name: Ubii - Seguridad
on: [push, pull_request]
jobs:
  adversarial:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Tests adversariales (Rust)
        run: cd adversarial && cargo run --release
```
Además: `npm run build` de la PWA y `tsc --noEmit` del backend.

---

## NOTAS DE ORDEN

- **A7 antes que A1**: las migraciones deben estar ordenadas antes de
  replicarlas en la BD nueva.
- **A4 antes de A1**: la configuración de cache es código, no datos.
- **A2 toca las RPC de préstamo**: verifica que la Rama B (especialmente B1,
  el subpago) ya está aplicada, porque ambas tocan `approve_ubii_payment`.
- **A5, A6, A8, A9 son independientes**: se pueden paralelizar.

## DEFINICIÓN DE HECHO

- [ ] A1 — BD de Ubii separada de la veterinaria
- [ ] A2 — Una sola fuente de verdad para interés/cuotas (PWA no calcula)
- [ ] A3 — Cartera del prestamista real (no todo en cero)
- [ ] A4 — Cache del SW sin fuga entre usuarios; logout limpia
- [ ] A5 — CORS estricto en producción
- [ ] A6 — Cola offline no reintenta errores no reintentables
- [ ] A7 — Migraciones versionadas, idempotentes y en orden
- [ ] A8 — Rate limiting
- [ ] A9 — Anti-replay de nonce en el webhook de Binance
- [ ] CI ejecutando la batería adversarial en cada push
---

## HALLAZGO CRITICO AGREGADO (2026-11-20) — A10

> **Este hallazgo se discovered DESPUES de escribir este prompt, durante la
> Rama B. Es el mas grave de todos los de seguridad y DEBE resolverse antes
> de desplegar.**

### A10 — La identidad del caller en las RPC nunca se resolvio ⛔ CRITICA

**Problema.** Las 6 RPC de Ubii que validan pertenencia usaban:

```sql
v_caller := NULLIF(current_setting('request.jwt.claim.sub', TRUE), '')::uuid;
```

**PostgREST v12+ (el que usa Supabase) ya NO expone cada claim como un GUC
individual.** Expone el JWT completo como JSON en `request.jwt.claims`. El GUC
`request.jwt.claim.sub` **no existe**.

Probe empirico (con token de sesion valido):

```
claims    = {"sub":"344554f9-...","role":"authenticated","email":"..."}
claim_sub = null
```

Por tanto `current_setting(...)` devolvia **siempre NULL**, y la comprobacion
`IF v_caller IS NOT NULL THEN ... END IF` **nunca se ejecutaba**. Todas las
guardas de propiedad estaban anuladas desde que se escribieron, sin que nada
lo indicara.

**Impacto medido (KYC-05).** Un prestatario enviaba KYC (fotos) sobre el
perfil de **otra persona**:

```
POST /rest/v1/rpc/submit_ubii_kyc   ->  HTTP 200
"Recaudos recibidos. La mesa de control revisara su identidad."

-> victima: kyc_status = 'pending_review'
-> victima: linea de credito SUSPENDIDA
```

El atacante podia **bloquear la linea de credito** de cualquier cliente cuyo
UUID conociera. Y la mesa de control (aprobar/rechazar KYC) era operable por
el propio prestatario.

**Tarea.** Ya aplicada en `backend/scripts/migration_jwt_caller_identity.sql`:

1. Crear `public.ubii_caller_id()` que lee `request.jwt.claims` (JSON,
   PostgREST v12+) y, como respaldo, `request.jwt.claim.sub` (v11).
2. Re-declarar las 6 RPC con **firma explicita** usando el helper.

> **Trampa tecnica:** `pg_proc.prosrc` solo guarda el *cuerpo* de la funcion,
> no su declaracion. Un `CREATE OR REPLACE` armado sobre `prosrc` falla con
> `cannot change name of input parameter "p_profile_id"`. Hay que re-declarar
> la firma completa de cada RPC.

3. **Auditar TODO el codigo** que lea `request.jwt.claim.*`: el patron debe
   ser `public.ubii_caller_id()`.

4. Anadir el caso `AUTH-13` a la bateria adversarial: verifica que la sesion
   de un prestatario no opera la mesa de control.

**Criterio de verificacion.** Con token de prestatario:
- `approve_ubii_kyc` -> `42501`, el KYC sigue `pending_review`.
- `submit_ubii_kyc` sobre otro perfil -> `42501`, la victima no cambia.
