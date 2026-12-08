# Ubii Lending

Plataforma de microcréditos y financiamiento con soporte multi-moneda (tasa BCV), pagos P2P, integración con Binance Pay, flujo KYC y gestión de cartera y cobranza en campo. Combina una PWA dual (prestatario y personal/prestamista con operación *offline-first*), una API en Node.js/Express/TypeScript, una pila self-hosted de Supabase y un core contable sobre Frappe/ERPNext/Lending.

## Arquitectura General

```mermaid
flowchart TD
    Internet["Internet / Usuarios"] -->|"HTTPS (Cloudflare Tunnel)"| Caddy["Caddy Reverse Proxy"]

    Caddy -->|"/"| PWA["PWA React 19 + Vite (Modo Cliente y Staff)"]
    Caddy -->|"/api/*"| Backend["Backend API Express / TypeScript (:4000)"]
    Caddy -->|"/auth/v1/*"| GoTrue["Supabase GoTrue Auth (:9999)"]
    Caddy -->|"/rest/v1/*"| PostgREST["Supabase PostgREST (:3000)"]

    PWA <-->|"Cola y cache local"| Dexie[("Dexie / IndexedDB (Offline-First)")]
    PWA -->|"WebSockets"| Realtime["Supabase Realtime (:4000)"]
    PWA -->|"Proxy /api (Sandbox)"| Backend

    Backend -->|"SQL (pg pool)"| Postgres[("Supabase Postgres 17")]
    Backend -->|"Validacion JWT / Auth"| GoTrue
    Backend -->|"REST API (Token)"| Frappe["Frappe / ERPNext / Lending (:8000)"]
    Backend -->|"Consultas y webhooks"| External["Servicios Externos (BCV / Binance Pay / SMTP)"]

    GoTrue --> Postgres
    PostgREST --> Postgres
    Realtime --> Postgres

    Frappe --> MariaDB[("MariaDB 10.6")]
    Frappe --> Redis[("Redis Cache y Queue")]
```

## Stack Tecnológico

- **Frontend (PWA)**: React 19 (`19.1.10`), TypeScript, Vite 6, Tailwind CSS, Dexie 4 (IndexedDB), `@supabase/supabase-js`, `lucide-react`, `qrcode`. Servida con Nginx en contenedor.
- **Backend API**: Node.js, Express 4, TypeScript 5, `pg`, `@supabase/supabase-js`, `jsonwebtoken`, `helmet`, `cors`, `express-rate-limit`, `axios`, `nodemailer`.
- **Datos, Auth y Tiempo Real (Supabase self-hosted)**:
  - `postgres`: Supabase Postgres 17 (`17.6.1.143`)
  - `gotrue`: Supabase GoTrue (`v2.198.0`)
  - `postgrest`: PostgREST (`v14.14`)
  - `realtime`: Supabase Realtime (`v2.34.53`)
  - `storage`: Supabase Storage API (`v1.96.0`), bucket privado `kyc-documents`
- **Core Contable**: Frappe Bench (`frappe/bench:latest` con apps `frappe`, `erpnext` y `lending`), MariaDB 10.6 y Redis (`redis:alpine`).
- **Orquestación**: Docker Compose para desarrollo de Frappe ([docker-compose.yml](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/docker-compose.yml)), entorno Sandbox ([deploy/docker-compose.sandbox.yml](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/deploy/docker-compose.sandbox.yml)) y Producción ([deploy/docker-compose.prod.yml](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/deploy/docker-compose.prod.yml)).

## Módulos Principales

### 1. PWA Cliente + Staff Offline-First (`ubii-lending-pwa/src/`)
La aplicación ([App.tsx](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/ubii-lending-pwa/src/App.tsx)) detecta el rol del usuario autenticado mediante `staffService.getIdentity()` y habilita la interfaz correspondiente:
- **Modo Prestatario**: Vistas `HomeView`, `LoansView`, `HistoryView`, `ProfileView` y `AppModals`, junto con `AuthScreen` y `KycPendingScreen`. Gestión de estado mediante `useUbiiAuth`, `useUbiiLoans`, `useUbiiTransfers` y `useUbiiAppData`.
- **Modo Staff (Prestamista)**: Vistas `StaffHomeView`, `StaffPortfolioView` y modal `StaffCollectionModal` con el hook `useUbiiStaff` para gestión de cartera, mora y cobranza en campo.
- **Motor Offline-First**: Implementado en [localDb.ts](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/ubii-lending-pwa/src/services/localDb.ts) (base IndexedDB `ubii_lending` con tablas `operations`, `portfolio`, `borrowers`, `borrowerDetails` y `meta`) y [syncEngine.ts](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/ubii-lending-pwa/src/services/syncEngine.ts), que encola operaciones con clave de idempotencia (`operationId`) y las reintenta con *backoff* exponencial con *jitter* (hasta 5 intentos; los errores `4xx` no se reintentan).

### 2. Backend Express/TypeScript (`backend/src/`)
El servidor ([server.ts](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/backend/src/server.ts)) configura `helmet`, CORS estricto por entorno, `trust proxy`, `requestLogger`, limitación de tasa (`globalLimiter` y `publicLimiter`), manejo centralizado de errores y *health checks* (`/health`, `/api/health`). Sus rutas se agrupan según política de acceso:
- **Públicas (`publicLimiter`)**: `/api/bcv` (cotización BCV) y `/api/binance/webhook` (verificación criptográfica sobre `rawBody`).
- **Autenticación propia (`authLimiter`)**: `/api/auth` (envío y verificación de OTP y registro de prestatarios). El alta pública de GoTrue está desactivada en producción.
- **Prestatario autenticado (`requireAuth`)**: `/api/binance`, `/api/notifications`, `/api/p2p`, `/api/payments`, `/api/loans` y `/api/bank-accounts`.
- **Personal / Staff**: `/api/staff` y, por permisos (`requirePermission`, resueltos en base con `get_ubii_staff_permissions`), `/api/admin/kyc`, `/api/admin/payments`, `/api/admin/staff`, `/api/admin/jobs`, `/api/frappe` y `/api/email`.
- **Gamificación**: `/api/gamification/rules` (lectura pública; la edición exige el permiso `gamification.manage`).

### 3. Supabase Self-Hosted (`deploy/`)
Provee autenticación JWT (`gotrue`), API REST/RPC sobre el esquema `public` (`postgrest`), suscripciones en tiempo real (`realtime`) y persistencia principal en `postgres`. En producción corre en la red interna `ubii-net` sin exponer puertos de base de datos al host.

### 4. Migraciones de base de datos (`backend/scripts/migrations/`)
La secuencia se aplica con `backend/scripts/migrate.sh`, que registra cada fichero por su nombre en `public.ubii_schema_migrations` (por eso los números y los nombres son únicos y consecutivos):

| Nº | Fichero | Origen |
|----|---------|--------|
| 000-012 | `000_base_schema` … `012_staff_grants` | común |
| 013 | `013_gamification_rules` | main |
| 014 | `014_security_and_gamification_hardening` | main |
| 015 | `015_comprehensive_security_and_rls_hardening` | main |
| 016 | `016_kyc_storage_bucket_and_rls` | main |
| 017 | `017_database_and_storage_hardening` | main |
| 018 | `018_security_and_consistency_hardening` | Will855/ramiro (era 013) |
| 019 | `019_full_security_hardening` | Will855/ramiro (era 014) |
| 020 | `020_comprehensive_security_and_rls_hardening_v2` | Will855/ramiro (era 015, mismo nombre que la 015 de main con contenido distinto) |
| 021 | `021_security_notifications_indexes_hardening` | Will855/ramiro (era 018) |
| 022 | `022_staff_kyc_permissions` | Will855/ramiro (era 019) |
| 023 | `023_merge_gamification_security_reconciliation` | fusión: deja la versión final de los objetos que ambas ramas definían |

`database_migrations.sql` es un script maestro anterior a esta secuencia; no la replica y ningún script de despliegue lo aplica.

### 5. Core Contable Frappe / ERPNext / Lending
Ejecutado mediante `bench start` con `mariadb` y `redis` ([docker-compose.yml](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/docker-compose.yml) y [deploy/docker-compose.prod.yml](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/deploy/docker-compose.prod.yml)). El backend se integra por REST API desde [frappeService.ts](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/backend/src/services/frappeService.ts) para verificar conectividad y sincronizar clientes y préstamos con ERPNext/Lending. En el entorno Sandbox ([deploy/docker-compose.sandbox.yml](file:///home/parz7val/Documents/01_Proyectos_y_Codigo/frappe-lending-dev/deploy/docker-compose.sandbox.yml)) este bloque se omite para agilizar el desarrollo local.
