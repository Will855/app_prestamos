# Documentación Técnica: Backend Dedicado y Módulos de Ubii Lending

> **Fecha:** Noviembre 2026  
> **Versión:** 2.0.0-PROD  
> **Estado:** ✅ IMPLEMENTADO Y VERIFICADO  
> **Arquitectura:** Node.js + TypeScript (Backend Dedicado) & React + Vite (PWA Mobile-First)  
> **Persistencia:** Supabase PostgreSQL (Port 54322) & Kong Gateway (Port 54321)  
> **Mailing Local:** Mailpit (Port 1025 / Web UI 54324)

---

## 1. Resumen Ejecutivo de la Arquitectura

Ubii Lending cuenta con una arquitectura desacoplada de alto rendimiento compuesta por:
1. **Frontend PWA (`ubii-lending-pwa`):** Aplicación web progresiva móvil-first con diseño estilizado Ubii (paleta violeta `#7B2CBF` y cian `#00F0FF`, fondo dark `#0B0E14`), switch bimonetario USD / Bs. BCV en tiempo real, centro de notificaciones, transferencias P2P, cobro con QR dinámico/estático, pasarela Binance Pay y mesa de control back-office integrada.
2. **Backend Dedicado (`backend/`):** API RESTful de grado financiero construida en Node.js + TypeScript con Express, Helmet, CORS, conexión a PostgreSQL vía `pg` pool y `@supabase/supabase-js`, servicio de correo con Mailpit/SMTP, cotización oficial BCV con caché y fallback, cálculo de IGTF (3%), pasarela criptográfica Binance Pay con verificación estricta HMAC-SHA512 y soporte Web Push.

---

## 2. Especificación de Endpoints del Backend (`backend/`)

### 2.1 Módulo KYC & Mesa de Control (`/api/admin/kyc`)

| Método | Endpoint | Descripción | Parámetros / Body |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/kyc/pending` | Lista todas las solicitudes de verificación pendientes con fotos de cédula y selfie, ingresos declarados y datos de contacto. | Ninguno |
| `POST` | `/api/admin/kyc/approve` | Aprueba la verificación KYC, activa la línea de crédito en PostgreSQL, registra auditoría y despacha email de bienvenida/activación. | `{ profileId: string, notes?: string }` |
| `POST` | `/api/admin/kyc/reject` | Rechaza la verificación KYC documentando el motivo exacto, suspende la línea y notifica por correo electrónico al usuario. | `{ profileId: string, reason: string }` |

### 2.2 Módulo Administración de Pagos (`/api/admin/payments`)

| Método | Endpoint | Descripción | Parámetros / Body |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/payments/pending` | Lista los comprobantes de pago móvil o transferencias bancarias pendientes de conciliación por los operadores. | Ninguno |
| `POST` | `/api/admin/payments/approve` | Concilia y aprueba el pago en 1 toque, ejecutando la función RPC `pay_ubii_installment`, sumando puntos de Score (+15 a +25 pts), actualizando racha y despachando recibo digital. | `{ paymentId: string }` o `{ loanId, installmentId, referenceNumber, bankOrigin }` |
| `POST` | `/api/admin/payments/reject` | Rechaza el comprobante con motivo documentado (ej: referencia no acreditada) y notifica al usuario. | `{ paymentId: string, reason: string }` |

### 2.3 Módulo Binance Pay (`/api/binance`)

| Método | Endpoint | Descripción | Parámetros / Body |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/binance/create-order` | Genera orden de cobro en USDT, prepayId único, deep link universal a la app de Binance (`binance://pay?...`) y URL para código QR. | `{ amount: number, currency?: "USDT", description?: string, profileId?: string, loanId?: string, installmentId?: string }` |
| `POST` | `/api/binance/webhook` | Webhook de notificación de pago de Binance Pay con validación estricta criptográfica HMAC-SHA512 y timestamp anti-replay. Procesa el pago en PostgreSQL y despacha comprobante. | Cabeceras: `Binancepay-Timestamp`, `Binancepay-Nonce`, `Binancepay-Signature`<br>Body: Payload oficial de Binance |
| `POST` | `/api/binance/payout` | Desembolsa o retira fondos desde el cupo/billetera del usuario hacia una cuenta de Binance vía Binance Pay ID, UID o Correo. | `{ profileId: string, recipientType: "UID"\|"PAY_ID"\|"EMAIL", recipientValue: string, amount: number }` |

#### Especificación Criptográfica del Webhook Binance Pay:
```typescript
// Firma esperada Binance Pay HMAC-SHA512:
const payloadToSign = `${timestamp}\n${nonce}\n${rawBody}\n`;
const expectedSignature = crypto
  .createHmac('sha512', secretKey)
  .update(payloadToSign)
  .digest('hex')
  .toUpperCase();
```
- Se valida una ventana temporal de 5 minutos (300,000 ms) para prevenir ataques de repetición (*replay attacks*).
- Se utiliza comparación en tiempo constante (`crypto.timingSafeEqual`) para mitigar vulnerabilidades de ataque por canal lateral (*timing attacks*).

### 2.4 Módulo Tasa Oficial BCV e IGTF (`/api/bcv`)

| Método | Endpoint | Descripción | Parámetros / Body |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/bcv/rate` | Consulta la cotización oficial del Banco Central de Venezuela (USD/VES) con caché en memoria (TTL 1 hora) y fallback dinámico. | Ninguno |
| `POST` | `/api/bcv/calculate-igtf` | Calcula de forma transparente la alícuota del 3% correspondiente a la Ley de Impuesto a las Grandes Transacciones Financieras (IGTF) para operaciones en divisas o USDT. | `{ amountUSD: number, paymentMethod: "binance_usdt"\|"pago_movil"\|"usd_cash"\|"zelle" }` |

### 2.5 Servicio de Notificaciones Push & In-App (`/api/notifications`)

| Método | Endpoint | Descripción | Parámetros / Body |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/notifications/:profileId` | Lista notificaciones del usuario con contador de no leídas y filtro por categoría (`all`, `payments`, `loans`, `security`). | Parámetro de ruta `profileId`, query param opcional `category` |
| `POST` | `/api/notifications/send` | Crea y almacena una notificación in-app y despacha a suscripciones Web Push activas. | `{ profileId: string, title: string, message: string, category?: string }` |
| `PATCH` | `/api/notifications/:id/read` | Marca una notificación específica como leída. | Parámetro de ruta `id` |
| `POST` | `/api/notifications/mark-all-read` | Marca todas las notificaciones del usuario como leídas. | `{ profileId: string }` |
| `POST` | `/api/notifications/push-subscription` | Registra el endpoint y credenciales criptográficas de suscripción Web Push del navegador. | `{ profileId: string, subscription: WebPushSubscription }` |

### 2.6 Módulo de Transferencias P2P (`/api/p2p`)

| Método | Endpoint | Descripción | Parámetros / Body |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/p2p/lookup-recipient` | Búsqueda en tiempo real de beneficiarios registrados en Ubii por Cédula, Teléfono o Correo, retornando su nombre oficial y estado de verificación. | `{ identifier: string }` |
| `POST` | `/api/p2p/transfer` | Ejecuta la transferencia atómica de saldo/cupo entre usuarios con desglose bimonetario USD / Bs. (tasa BCV), debitando al emisor, acreditando al receptor y registrando los comprobantes. | `{ senderProfileId: string, recipientProfileId: string, amountUSD: number, note?: string }` |

---

## 3. Servicio de Correo Electrónico (`emailService.ts`)

Integrado con **Mailpit** en el entorno de desarrollo local (`localhost:1025` / Web UI `http://localhost:54324`) y preparado para servidores SMTP de producción mediante variables de entorno (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`).

### Plantillas HTML Implementadas con la Marca Ubii:
1. **Bienvenida al Usuario (`sendWelcomeEmail`):** Saludo personalizado, activación de la cuenta, presentación de la línea Semilla ($50.00 USD) y guía de ascenso de nivel.
2. **Verificación KYC Aprobada (`sendKycApprovedEmail`):** Celebración con badge esmeralda, notificación de cupo disponible y puntos de score ganados (+50 pts).
3. **Verificación KYC Observada (`sendKycRejectedEmail`):** Documentación del motivo específico de rechazo y recomendaciones prácticas para el reenvío de recaudos.
4. **Comprobante de Desembolso de Crédito (`sendLoanDisbursementEmail`):** Identificador de préstamo (`UBI-YYMM-XXXX`), monto en USD, equivalente en Bolívares según tasa oficial BCV, cronograma semanal y valor de cada cuota.
5. **Recibo de Pago de Cuota (`sendPaymentReceiptEmail`):** Número de referencia, cuota saldada, saldo pendiente, nueva racha de pagos puntuales y Score actualizado.
6. **Alerta Preventiva de Cuota por Vencer (`sendInstallmentDueAlertEmail`):** Recordatorio amigable 48 horas antes de la fecha límite para proteger la racha consecutiva y evitar sanciones de Score.

---

## 4. Componentes del Frontend PWA (`ubii-lending-pwa`)

### 4.1 Barra Superior (`Header.tsx`)
- **Switch Bimonetario (USD / Bs. BCV):** Alterna la presentación de saldos en toda la aplicación entre Dólares estadounidenses y Bolívares al cambio oficial del BCV.
- **Indicador de Tasa Oficial BCV:** Muestra la cotización en vivo con indicador de pulso verde y valor actualizado.
- **Campana de Notificaciones Interactiva:** Con badge animado que indica el número exacto de notificaciones no leídas.
- **Acceso a Mesa de Control (Admin Desk):** Botón directo para que los operadores autorizados accedan al panel de verificación y conciliación.

### 4.2 Módulo de Transferencias P2P (`P2PTransferModal.tsx`)
- Búsqueda en vivo de beneficiarios por cédula, teléfono o email.
- Confirmación visual de titularidad con avatar e insignia de verificación.
- Entrada bimonetaria de monto con conversión automática en tiempo real.
- Ejecución con confetti y comprobante digital detallado.

### 4.3 Módulo Cobrar / Recibir Pagos (`ReceivePaymentModal.tsx`)
- Selector entre **QR Dinámico** (personalizado con monto exacto en USD y Bs.) y **QR Estático** de la cuenta.
- Presentación de datos de Pago Móvil (Banco 0102, Teléfono, Cédula) con botones de copiado en 1 clic.
- Botón de compartir nativo (*Web Share API*).

### 4.4 Integración Binance Pay (`BinancePayModal.tsx`)
- **Pestaña Pagar / Recargar:** Generación de orden Binance Pay, visualización de código QR con estilo Binance (amarillo `#F3BA2F`), cálculo transparente de IGTF (3%), botón *deep link* directo a la app de Binance y verificación de estado en tiempo real.
- **Pestaña Retirar a Binance:** Selección de Pay ID, UID o Correo, validación de límite disponible y despacho inmediato.

### 4.5 Centro de Notificaciones In-App (`NotificationsDrawer.tsx`)
- Cajón deslizante lateral con filtros por categoría: **Todos**, **Pagos**, **Préstamos** y **Seguridad**.
- Marcar elementos individuales como leídos con un toque y botón "Marcar todas".
- Refresco manual y automático.

### 4.6 Mesa de Control y Back-Office Administrativo (`AdminBackofficeModal.tsx`)
- **Pestaña Verificación KYC:** Fichas de solicitantes con visualización interactiva de documento de identidad vs selfie biométrico, visualizador con zoom de alta resolución, aprobación en 1 clic y rechazo con notas documentadas.
- **Pestaña Conciliar Pagos:** Lista de pagos móviles y transferencias pendientes, referencia bancaria, monto y conciliación atómica con amortización del crédito.

---

## 5. Verificación de Compilación y Comandos de Ejecución

### Backend:
```bash
# Entrar al directorio
cd backend

# Compilar TypeScript (0 errores)
npm run build

# Iniciar servidor en producción
npm start

# Iniciar en modo desarrollo con recarga en caliente
npm run dev
```

### Frontend PWA:
```bash
# Entrar al directorio
cd ubii-lending-pwa

# Compilación de producción (0 errores)
npm run build

# Iniciar servidor de desarrollo
npm run dev
```
