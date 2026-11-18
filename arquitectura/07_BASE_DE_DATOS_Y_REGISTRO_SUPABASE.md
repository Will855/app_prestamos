# Arquitectura de Base de Datos y Proceso de Registro (Supabase + Ubii)

Este documento describe el modelo relacional, las políticas de seguridad (RLS), las funciones RPC atómicas y el flujo de autenticación/onboarding implementado en **Supabase PostgreSQL** para la aplicación de crédito móvil estilo **Ubii**.

---

## 1. Topología de Datos en Supabase

Para garantizar aislamiento, integridad referencial y performance <50ms, las tablas del cliente residen en la base de datos PostgreSQL de Supabase gestionadas bajo el esquema `public`, con prefijo `ubii_`:

```mermaid
erDiagram
    auth_users ||--|| ubii_profiles : "1:1 vinculación identidad"
    ubii_profiles ||--|| ubii_credit_lines : "1:1 línea de crédito gamificada"
    ubii_profiles ||--o{ ubii_loans : "1:N solicitudes de préstamo"
    ubii_loans ||--|{ ubii_installments : "1:N cuotas de amortización"
    ubii_loans ||--o{ ubii_payments : "1:N recibos de pago"
    ubii_profiles ||--o{ ubii_transactions : "1:N movimientos de billetera"
```

---

## 2. Definición de Tablas Relacionales

### 2.1 `ubii_profiles` (Datos Personales y KYC)
| Campo | Tipo | Restricción | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | UUID | PK, DEFAULT gen_random_uuid() | Identificador único del perfil |
| `auth_user_id` | UUID | FK -> `auth.users(id)` | Enlace con la autenticación de Supabase GoTrue |
| `cedula_type` | VARCHAR(2) | 'V' o 'E' | Tipo de documento venezolano |
| `cedula_number` | VARCHAR(15) | UNIQUE, NOT NULL | Número de cédula sin puntos ni guiones |
| `first_name` | VARCHAR(60) | NOT NULL | Nombres |
| `last_name` | VARCHAR(60) | NOT NULL | Apellidos |
| `full_name` | VARCHAR(120) | GENERATED ALWAYS | Concatenación automática de nombre completo |
| `phone` | VARCHAR(25) | UNIQUE, NOT NULL | Teléfono móvil (0412, 0414, 0424, 0416, 0426) |
| `email` | VARCHAR(120) | UNIQUE, NOT NULL | Correo electrónico en minúsculas |
| `occupation` | VARCHAR(80) | DEFAULT 'Independiente' | Actividad económica reportada |
| `monthly_income` | NUMERIC(12,2)| DEFAULT 250.00 | Estimación de ingresos mensuales en USD |
| `birth_date` | DATE | NULLABLE | Fecha de nacimiento para scoring de edad |
| `created_at` | TIMESTAMPTZ | DEFAULT NOW() | Fecha de alta del cliente |

### 2.2 `ubii_credit_lines` (Matriz Gamificada)
| Campo | Tipo | Restricción | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | UUID | PK | Identificador de la línea |
| `profile_id` | UUID | FK -> `ubii_profiles(id)` | Enlace al perfil de cliente |
| `tier` | VARCHAR(20) | 'bronce', 'plata', 'oro', 'platino' | Rango actual del usuario |
| `total_limit` | NUMERIC(12,2)| NOT NULL DEFAULT 50.00 | Cupo máximo aprobado según nivel |
| `available_limit` | NUMERIC(12,2)| NOT NULL DEFAULT 50.00 | Cupo líquido para solicitar de inmediato |
| `active_loan_amount`| NUMERIC(12,2)| NOT NULL DEFAULT 0.00 | Monto adeudado en préstamos vigentes |
| `credit_score` | INT | NOT NULL DEFAULT 350 | Puntaje de crédito (0 a 1000) |
| `payment_streak` | INT | NOT NULL DEFAULT 0 | Número de pagos puntuales consecutivos |
| `payments_to_next_tier` | INT | NOT NULL DEFAULT 3 | Cuotas restantes para el siguiente ascenso |

---

## 3. Funciones RPC Atómicas (Stored Procedures)

Para evitar condiciones de carrera, inconsistencias o escrituras parciales, todas las operaciones críticas se ejecutan dentro de funciones PostgreSQL `SECURITY DEFINER`:

1. **`register_ubii_user(...)`**:
   - Valida unicidad de cédula, teléfono y correo electrónico.
   - Crea el registro en `ubii_profiles`.
   - Inicializa automáticamente la línea de crédito en **Nivel Bronce (Semilla) con $50.00 USD** y Score 350.
   - Registra la transacción de bienvenida y desbloqueo.
   - Retorna el perfil y la línea de crédito consolidada.

2. **`lookup_ubii_login(p_identifier)`**:
   - Permite a los usuarios venezolanos iniciar sesión con su **Cédula (V-28123456 o 28123456)**, su **Teléfono (04121234567)** o su **Correo electrónico**, resolviendo el email correspondiente para autenticación GoTrue.

3. **`get_ubii_user_data(p_auth_user_id)`**:
   - Carga en una sola consulta estructurada el perfil del usuario, la línea de crédito, el préstamo activo con todas sus cuotas ordenadas y el historial de transacciones.

4. **`request_ubii_loan(...)`**:
   - Bloquea la fila de la línea de crédito con `FOR UPDATE` (Pessimistic Locking).
   - Verifica saldo disponible y que no existan préstamos impagos.
   - Disminuye `available_limit` y aumenta `active_loan_amount`.
   - Crea el registro de préstamo con su identificador `UBI-YYMM-XXXX` y genera automáticamente las cuotas semanales.

5. **`pay_ubii_installment(...)`**:
   - Registra el comprobante de Pago Móvil o transferencia.
   - Marca la cuota como pagada y activa la siguiente cuota (`due_soon`).
   - Repone el límite disponible.
   - Incrementa la racha de pagos (`payment_streak + 1`) y suma puntos al Score (+15 pts).
   - Evalúa si se cumplen los requisitos para **Ascenso de Nivel** (Bronce -> Plata -> Oro -> Platino) y actualiza automáticamente los límites.

---

## 4. Flujo de Registro y Onboarding (Estilo Ubii)

```mermaid
sequenceDiagram
    actor Usuario
    participant PWA as Ubii PWA (React)
    participant Auth as Supabase GoTrue
    participant DB as Supabase Postgres (RPC)

    Usuario->>PWA: Paso 1: Cédula (V/E), Teléfono y Correo
    PWA->>PWA: Validación de formato venezolano
    Usuario->>PWA: Paso 2: Creación de Contraseña y Aceptación de Términos
    Usuario->>PWA: Paso 3: Datos Personales, Ocupación e Ingreso ($)
    PWA->>Auth: supabase.auth.signUp(email, password)
    Auth-->>PWA: auth_user_id y JWT token
    PWA->>DB: rpc('register_ubii_user', payload)
    DB-->>PWA: Perfil creado + Línea Semilla $50.00 aprobada
    PWA->>Usuario: Paso 4: ¡Celebración con Confetti y Tarjeta Virtual Desbloqueada!
```

---

## 5. Credenciales y Conexión Local de Desarrollo

- **Supabase Kong Gateway:** `http://localhost:54321` (y accesible por IP local `http://192.168.0.60:54321` para pruebas en teléfonos móviles).
- **Postgres Database Port:** `54322`
- **Supabase Studio Dashboard:** `http://localhost:54323`
- **PWA Dev Server:** `http://localhost:5173` (y `http://192.168.0.60:5173`)
