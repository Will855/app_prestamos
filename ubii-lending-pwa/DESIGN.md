# Ubii Crédito — Auditoría Visual y Especificación de Rediseño (`DESIGN.md`)

**Estado del repositorio al auditar:** `origin/main` (`5a1be01`), sin PRs abiertos en `Will855/app_prestamos`.  
**Alcance:** Auditoría de `ubii-lending-pwa/` + propuesta completa (prestatario y personal/RBAC de `Will855/ramiro`) lista para ejecutar en cuanto `ladyfish` abra o fusione el PR de merge.

---

## 1. Diagnóstico: por qué la UI actual se percibe "hecha por IA"

Al contrastar el código actual y las capturas de `http://localhost:5173` (390×844 y 1440×900) contra `frontend-design`, `impeccable` (`operate.md`, `craft-floor.md`), `taste-skill` y `web-design-guidelines`, aparecen cinco familias de clichés y fallos estructurales:

### 1.1 Paleta y superficie de plantilla "crypto-fintech dark"
- **Fondo casi negro + violeta + cian neón:** `tailwind.config.js:11-24` y `src/index.css:6-46` usan `#0B0E14` + violeta `#6C5CE7` / `#7B2CBF` / `#9D4EDD` + cian eléctrico `#00F2FE` / `#00F0FF`. Tanto `taste-skill` (regla explícita contra violeta/lavanda) como `impeccable` (`new-work.md` §4: *"near-black with one neon accent and glowing edges"*) señalan exactamente esta combinación como el patrón más repetido de UI generada.
- **Halos sin desplazamiento y gradientes decorativos:** `shadow-ubii-purple`, `shadow-ubii-cyan` (`tailwind.config.js:31-32`), los dos círculos `blur-3xl` en `AuthScreen.tsx:360-361` y `KycPendingScreen.tsx:120`, y el blob radial `::before` en `index.css:36-46` son ornamento puro sin jerarquía ni función.
- **Glassmorphism indiscriminado:** `.glass-panel`, `.glass-nav` (`index.css:15-27`) y `backdrop-blur-xl` sobre tarjetas opacas (`AuthScreen.tsx:443`) introducen ruido visual y reducen contraste en móviles de gama media al sol.

### 1.2 Esqueumorfismo y contenedores genéricos
- **Tarjeta bancaria falsa en `HeroCreditCard.tsx:34-116`:** imita una tarjeta de plástico con ícono `Wifi` rotado 90° (`:47`), etiqueta `MEMBER` en inglés en mayúsculas (`:43`) y sello `100% Inmediato` (`:97`). Ubii es una línea de microcrédito bimonetario (USD / Bs. BCV) y cobranza en campo, no una tarjeta de crédito física.
- **Saturación de tarjetas redondeadas idénticas:** `rounded-3xl` / `rounded-[32px]` en cada bloque (`BottomNav.tsx:21`, `LoanSimulatorModal.tsx:131`, `StaffHomeView.tsx:127`) junto a una barra inferior flotante tipo "píldora" que desperdicia espacio vertical útil.
- **Escritorio sin layout:** en `1440×900` (`AuthScreen.tsx:358`, `App.tsx:127,201`), la aplicación simplemente centra una columna `max-w-md` en un vacío oscuro (`before-auth-register-1440.png`), y en `390×844` `flex-1 flex flex-col justify-center` deja más de 150 px de vacío entre el selector de pestañas y la tarjeta de formulario (`before-auth-register-390.png`).

### 1.3 Tipografía, copy y micro-animaciones de plantilla
- **Cuerpo mínimo roto:** abundan textos de `9px`, `10px` y `11px` (`BottomNav.tsx:40`, `QuickActions.tsx:92`, `HeroCreditCard.tsx:43,105`, `StaffHomeView.tsx:128,136,159`) y encabezados con *eyebrow* en `uppercase tracking-wider` (`HomeView.tsx:79`, `LoansView.tsx:28`), prohibido en `craft-floor.md`.
- **Emojis e íconos genéricos como identidad:** `Zap` (rayo) como logotipo (`App.tsx:113`, `AuthScreen.tsx:368`, `HeroCreditCard.tsx:39`), `Sparkles` pulsante (`Header.tsx:79`), y emojis en producción (`🎉` en `App.tsx:190` y `useUbiiAuth.ts:152`, `🏆` en `GamificationBar.tsx:34`, `⏳` en `KycPendingScreen.tsx:227`, `📲` en `AuthStepOtp.tsx:46`, `✅` en `AuthStepBiometrics.tsx:56,90`, `🟡` en `AuthStepCelebration.tsx:35`, `📡` en `StaffCollectionModal.tsx:92`).
- **Copy inflado y mezclado:** `"¡Bienvenido de vuelta!"`, `"100% Inmediato"`, `"Puntualidad de Acero"`, `"¡Disfrutar Mi Nuevo Cupo!"`, anglicismos sueltos (`MEMBER`, `Cero Fee`, `Score`), y errores/avisos con `alert()`/`confirm()` nativos (`ProfileView.tsx:42,48`, `KycPendingScreen.tsx:99,111`) o `prompt()` (`AdminBackofficeModal.tsx`).
- **Animación gratuita:** `animate-bounce` en el toast de notificación (`App.tsx:129,203`), en el contador de la campana (`Header.tsx:94`), en la llama de racha (`GamificationBar.tsx:59`) y en el trofeo (`LevelUpCelebration.tsx:55`); `animate-pulse` en puntos de estado y esqueletos.

### 1.4 Hallazgos técnicos (`web-design-guidelines`)
- `ubii-lending-pwa/index.html:6` — `maximum-scale=1.0, user-scalable=no` bloquea el zoom accesible.
- `ubii-lending-pwa/index.html:17` — `select-none` en `<body>` impide copiar montos, cédulas o referencias si el usuario lo necesita.
- `ubii-lending-pwa/src/index.css` — sin `prefers-reduced-motion`, sin tokens de foco `:focus-visible`, sin `tabular-nums` global para cifras monetarias.
- `ubii-lending-pwa/src/components/GamificationBar.tsx:19` y `NotificationsDrawer.tsx:167` — `<div onClick>` en lugar de `<button>`.
- `ubii-lending-pwa/src/components/Header.tsx:102`, `LoanSimulatorModal.tsx:145`, `PaymentModal.tsx:178`, `ProfileView.tsx:74,179` — botones de solo ícono sin `aria-label`.
- `ubii-lending-pwa/src/components/auth/AuthLoginForm.tsx:36,56` y `AuthStepIdentity.tsx:43,69,98` — `<label>` sin `htmlFor` asociado ni `autocomplete` en campos de autenticación.
- `ubii-lending-pwa/src/components/PaymentModal.tsx`, `LoanSimulatorModal.tsx`, `NotificationsDrawer.tsx` — modales/drawers sin `overscroll-behavior: contain` ni manejo de tecla `Escape`.
- `ubii-lending-pwa/src/components/AuthScreen.tsx:285`, `P2PTransferModal.tsx:93`, `BinancePayModal.tsx:101` — `canvas-confetti` se dispara sin respetar `prefers-reduced-motion`.
- `ubii-lending-pwa/src/views/ProfileView.tsx:42,48` y `KycPendingScreen.tsx:99,111` — uso de `window.confirm()` / `window.alert()` en lugar de confirmación inline y mensajes de error ligados al flujo.
- `ubii-lending-pwa/src/components/Header.tsx:36`, `HeroCreditCard.tsx:69`, `StaffPortfolioView.tsx:285` — mezcla de `toFixed(2)` con `toLocaleString('es-VE')` y ausencia de `font-variant-numeric: tabular-nums`.

---

## 2. Propuesta de Diseño Original: **Cartilla Bimonetaria Ubii**

### 2.1 Modo y escena física
- **Modo (`impeccable`):** **Operate** (aplicación financiera transaccional y de trabajo en campo). Prioridad absoluta: legibilidad inmediata bajo luz solar en Android de gama media, precisión numérica bimonetaria (USD / Bs. BCV), consistencia de controles entre módulos de prestatario y personal, y tolerancia offline sin teatralidad.
- **Referente cultural:** cartilla de ahorros y libreta de crédito venezolana contemporánea + hoja de cobro bancaria impresa en papel mineral claro, con tinta profunda y un único verde institucional sobrio. Sin estética crypto, sin neón, sin violeta.

### 2.2 Sistema de color (estrategia *Restrained* + 1 acento comprometido)
La interfaz es 92% neutra y cálida-mineral, dejando el color exclusivamente para la acción primaria, el instrumento de crédito principal y los estados de riesgo/conciliación:

| Token | Hex | Contraste s/fondo | Uso |
|---|---|---|---|
| `--ubii-ground` | `#F6F5F0` | — | Fondo general de la app (papel mineral claro, legible al sol) |
| `--ubii-surface` | `#FFFFFF` | — | Tarjetas, tablas, modales y hojas inferiores |
| `--ubii-inset` | `#ECEAE2` | — | Bandas de conversión BCV, pistas de pestañas, cabeceras de lista |
| `--ubii-border` | `#DCD9CE` | — | Borde estructural 1 px (reemplaza sombras difusas y glassmorphism) |
| `--ubii-ink` | `#12181B` | 15.8:1 | Títulos, cifras monetarias, cuerpo principal (nunca `#000`) |
| `--ubii-ink-muted` | `#535E63` | 5.9:1 | Fechas, etiquetas de campo, notas regulatorias |
| `--ubii-accent` | `#0B5D4B` | 7.6:1 (con blanco) | Botón primario, foco `:focus-visible`, pestaña activa, enlaces de acción |
| `--ubii-accent-hover` | `#084739` | 9.8:1 (con blanco) | Hover / active de botón primario |
| `--ubii-ledger` | `#102A24` | 13.4:1 (texto `#F6F5F0`) | Superficie exclusiva de la Libreta de Cupo (Hero) y saldo de cartera Staff |
| `--ubii-brass` | `#B47B14` | — | Indicador de nivel/racha y acento cálido discreto |
| `--ubii-ok` / `--ubii-ok-bg` | `#0D6E52` / `#E5F3EE` | 5.6:1 | Cuota pagada, KYC aprobado, conciliado |
| `--ubii-warn` / `--ubii-warn-bg` | `#8F5400` / `#FCF1DA` | 5.7:1 | En verificación, pendiente de conciliar, modo sin conexión |
| `--ubii-danger` / `--ubii-danger-bg` | `#B42318` / `#FDECEB` | 5.8:1 | En mora, KYC observado, eliminar cuenta |

### 2.3 Tipografía y escala numérica
- **Familia principal (`--font-sans`):** `'Public Sans'` (auto-hospedada o vía Google Fonts con `display=swap` y fallback `system-ui, -apple-system, sans-serif`) — clara, institucional y fuera de la lista de clichés (`Inter`, `DM Sans`, `Plus Jakarta Sans`, `Space Grotesk`).
- **Familia de datos (`--font-mono`):** `'JetBrains Mono'` — reservada estrictamente para referencias bancarias, números de cuenta de 20 dígitos, cédulas, códigos OTP y códigos de préstamo (`UBI-…`), nunca para etiquetas decorativas.
- **Cifras monetarias:** `font-variant-numeric: tabular-nums` obligatorio en todo monto USD, Bs., tasa BCV, cuota y conteo de puntos.
- **Escala fija en `rem` (`operate.md`):**
  - `h1` de vista: `1.375rem` (22 px), `font-weight: 700`, `letter-spacing: -0.02em`, `text-wrap: balance`.
  - `h2` de sección: `1rem` (16 px), `font-weight: 600` (en sentence case, **sin** `uppercase tracking-wider`).
  - Cuerpo e inputs: `0.9375rem`–`1rem` (15–16 px, evita zoom automático en iOS).
  - Metadatos / celdas de soporte: `0.8125rem` (13 px piso mínimo; se eliminan todos los textos de 9–11 px).

### 2.4 Geometría, elevación y layout responsivo
- **Radios (`sharp` fintech):** `--r-sm: 6px` (inputs, chips, badges), `--r-md: 10px` (filas internas, botones), `--r-lg: 12px` (tarjetas y modales en desktop; `rounded-t-2xl` en bottom sheets móviles). Se eliminan `rounded-3xl`, `rounded-[32px]` y barras de navegación flotantes tipo píldora.
- **Elevación declarada una sola vez:** tarjetas con `border: 1px solid #DCD9CE` y `box-shadow: none`; únicamente modales/drawers sobre backdrop `rgba(18, 24, 27, 0.45)` usan `0 16px 40px rgba(18, 24, 27, 0.14)`.
- **Shell responsivo real (móvil + escritorio):**
  - **Móvil (`< 768px`):** contenedor fluido hasta `480px`, barra superior anclada opaca (`border-b`) y barra inferior fija de borde a borde (`border-t`, altura `60px + env(safe-area-inset-bottom)`), sin márgenes flotantes.
  - **Escritorio (`>= 768px`):** shell de aplicación real con barra lateral izquierda fija (`232px`, logotipo Ubii, navegación de pestañas, estado de tasa BCV y botón de salida) + área de trabajo principal (`max-w-4xl`, grilla de 2 columnas en Inicio, Perfil y Cartera Staff). En Auth, diseño dividido (`2 columnas` en `>= 900px`): columna izquierda con identidad Ubii, explicación clara de los requisitos (Cédula, teléfono venezolano, verificación KYC) y pie SUDEBAN/BCV; columna derecha con el formulario sin huecos muertos.

### 2.5 Reglas de copia, iconografía y movimiento
- **Cero emojis en la UI:** sustituidos por íconos `lucide-react` con `strokeWidth={1.75}` y `aria-hidden="true"`.
- **Logotipo `public/logo.svg`:** monograma geométrico limpio de Ubii (doble arco/eslabón en `#0B5D4B` sobre `#F6F5F0` o blanco sobre `#102A24`), sin rayo `Zap` ni gradientes cian-violeta.
- **Voz de producto (`copy-tells.md` + `frontend-design`):** español venezolano claro, directo y verificable. Ejemplos:
  - *"Retirar Ahora"* → *"Solicitar desembolso"*
  - *"100% Inmediato"* → *"Acreditación el mismo día tras validación"* (o el dato exacto del producto)
  - *"Cero Fee"* → *"Sin comisión"*
  - *"¡Bienvenido de vuelta!"* → *"Ingresa a tu cuenta"*
  - *"Tu contraseña secreta"* → *"Contraseña"*
  - *"Puntualidad de Acero"* → *"Pago antes del vencimiento"*
- **Movimiento funcional (`operate.md`):** transiciones explícitas (`transition-colors`, `transition-transform`, nunca `transition-all`) de `150ms` `cubic-bezier(0.2, 0.8, 0.2, 1)`. Se eliminan `animate-bounce`, `animate-pulse` en indicadores vivos y `confetti` si `prefers-reduced-motion: reduce` está activo.

---

## 3. Plan de cambios por pantalla y componente

### A. Núcleo y estilos base
1. `index.html`: quitar `maximum-scale=1.0, user-scalable=no` y `select-none`; cambiar `<html lang="es">` (sin `class="dark"`), `theme-color` a `#F6F5F0`, cargar `Public Sans` y `JetBrains Mono`.
2. `src/index.css` & `tailwind.config.js`: definir paleta `ubii` sobre tokens claros (`ground`, `surface`, `inset`, `border`, `ink`, `accent`, `ledger`, estados), `tabular-nums`, `:focus-visible` global (`outline: 2px solid #0B5D4B; outline-offset: 2px`), reglas `@media (prefers-reduced-motion: reduce)` y eliminación de `.glass-panel` / `.glass-nav` / `.ubii-card-gradient` neón.
3. `public/logo.svg` y `public/manifest.json`: actualizar `background_color` y `theme_color` a `#F6F5F0` y el SVG de marca a `#0B5D4B`.
4. `src/App.tsx`:
   - Agregar enlace de salto (`Saltar al contenido`) hacia `#main-content`.
   - Reemplazar el splash de carga neón por un indicador sobrio con el isotipo Ubii y texto `"Cargando Ubii…"`.
   - Convertir el toast flotante en un aviso superior accesible (`role="status"`, `aria-live="polite"`, sin `animate-bounce`, sin emoji `🎉`).
   - Implementar el layout responsivo (sidebar en `md:` + bottom bar fija de borde a borde en móvil) tanto para prestatario como para personal (`StaffBottomNav` + `StaffDeskHome` de `Will855/ramiro`).

### B. Autenticación y Onboarding (`AuthScreen.tsx` + `components/auth/*`)
- Eliminar los `blur-3xl` radiales, el `flex-1 justify-center` que creaba el vacío en móvil, y los botones con gradiente púrpura.
- **Desktop (`md:grid md:grid-cols-12`):** panel informativo izquierdo (alcance de línea inicial, verificación KYC en 4 pasos, referencia BCV/SUDEBAN) y panel derecho con tabs sobrios (`Crear cuenta` / `Iniciar sesión`, borde inferior activo de 2 px en `#0B5D4B`).
- **Indicador de pasos (1–4):** barra segmentada limpia con título claro del paso actual y contraste 7:1.
- **`AuthLoginForm` / `AuthStepIdentity` / `AuthStepOtp` / `AuthStepBiometrics` / `AuthStepPersonalProfile` / `AuthStepCelebration`:**
  - Asociar cada `<label htmlFor="...">` a su `<input>`/`<select>`; añadir `autoComplete` (`username`, `current-password`, `new-password`, `tel`, `email`, `one-time-code`).
  - Inputs blancos con borde `#DCD9CE`, altura `44px`, texto `16px`.
  - En `AuthStepOtp`, mostrar el código de prueba (cuando el backend lo devuelva) en una caja informativa limpia sin emoji `📲` ni degradado neón.
  - En `AuthStepCelebration`, reemplazar `⏳` y gradientes por una tarjeta de estado de verificación con ícono `Clock` y resumen tabular de la solicitud.

### C. Sala de espera y corrección KYC (`KycPendingScreen.tsx`)
- Rediseñar sobre fondo `#F6F5F0` con tarjeta única `#FFFFFF`, badge de estado claro (`En revisión manual` en ámbar legible / `Documentos observados` en rojo `#B42318`), lista de verificación con pasos completados y botón secundario limpio `"Consultar estado actual"`.
- Reemplazar los `alert()` de `handleSendNewKyc` por estado de error inline dentro de la tarjeta.

### D. Vistas del Prestatario
1. **`Header.tsx`:** barra fija opaca con borde inferior `#DCD9CE`; izquierda: iniciales del titular + nombre + enlace limpio al escalafón de nivel (sin `Sparkles` pulsante); derecha: selector segmentado bimonetario `USD / Bs.` con tasa oficial BCV en `tabular-nums`, botón de notificaciones (badge numérico sobrio sin `animate-bounce`, `aria-label`) y botón de cerrar sesión (`aria-label`).
2. **`HeroCreditCard.tsx` ("Libreta de Cupo"):**
   - Tarjeta sólida en `#102A24` con borde `#1D4239` (sin `Wifi`, sin `MEMBER`, sin blob radial).
   - Cabecera sobria: `"Línea de crédito disponible"` + nivel actual (`Nivel 2 · Plata`) + botón `Ocultar/Mostrar saldo` con `aria-label`.
   - Cifra principal en `tabular-nums` grande (`2.25rem`), conversión exacta a Bs. BCV debajo en una línea limpia, y cupo total asignado en pie tabular junto al botón primario blanco/verde `"Solicitar desembolso"`.
3. **`GamificationBar.tsx`:** convertir el contenedor en `<button>` semántico; barra de progreso plana de `6px` en `#0B5D4B` sobre `#ECEAE2`; eliminar `animate-bounce` de la llama de racha; mostrar `"Racha: X pagos puntuales"` y `"Score: Y pts"` en una sola fila legible de 13 px.
4. **`QuickActions.tsx`:** grilla de 3 columnas en móvil / 6 en desktop con botones uniformes `#FFFFFF` borde `#DCD9CE`, ícono en `#0B5D4B` (o `#8F5400` neutro para Binance Pay, sin badges minúsculos de 7.5 px pegados con gradiente). Etiquetas concisas: `Solicitar`, `Pagar cuota`, `Enviar P2P`, `Cobrar / QR`, `Binance Pay`, `Simulador`.
5. **`ActiveLoanCard.tsx`:** tarjeta blanca estructurada en tres bandas con divisores de 1 px (`Saldo por pagar` + badge de estado; caja `Inset` con próxima cuota y fecha de vencimiento; barra de avance y par de acciones `Pagar cuota` + `Ver detalles`).
6. **`HomeView.tsx`:** actividad reciente con filas separadas por divisores de 1 px (`tabular-nums` en montos) y pie regulatorio SUDEBAN / BCV sobrio sin tarjeta oscura flotante.
7. **`LoansView.tsx` y `HistoryView.tsx`:** encabezados limpios en sentence case (`Mis créditos`, `Historial de movimientos`), cronograma de cuotas en formato de lista tabular alineada (`#`, fecha, monto `tabular-nums`, badge de estado de alto contraste) y estado vacío accionable.
8. **`ProfileView.tsx`:** ficha de datos personales en lista clave-valor limpia; sección de cuentas bancarias / Pago Móvil con botón `"Agregar cuenta"`, confirmación inline para eliminar cuenta (eliminando `window.confirm` / `window.alert`) y nota regulatoria en `13px`.

### E. Modales y Drawers del Prestatario
Unificar los 7 modales (`LoanSimulatorModal`, `PaymentModal`, `P2PTransferModal`, `ReceivePaymentModal`, `BinancePayModal`, `BankAccountModal`, `LevelRoadmapModal`, `LevelUpCelebration`, `CameraCaptureModal`) y `NotificationsDrawer`:
- Contenedor consistente (`#FFFFFF`, `border: 1px solid #DCD9CE`, `overscroll-behavior: contain`, soporte tecla `Escape`, `aria-label` en botón cerrar).
- En `NotificationsDrawer.tsx`, convertir cada fila de notificación en `<button>` accesible y eliminar texto `10px`.
- En `ReceivePaymentModal.tsx` y `BinancePayModal.tsx`, fijar `width` y `height` en el `<img>` del QR (`240×240`) sobre fondo blanco con margen claro para lectura fiable por cámara.

### F. Vistas y Modales del Personal / RBAC (compatibles con `Will855/ramiro`)
1. **`StaffHomeView.tsx`:** tarjeta resumen de cartera en `#102A24` (`Saldo por cobrar`, `Colocado`, `Cobrado`, `Créditos activos`), avisos de red/cola offline con contraste sólido (sin `animate-pulse`), tarjetas de actividad diaria y alertas de morosidad/conciliación como filas accionables limpias.
2. **`StaffPortfolioView.tsx` ("Hoja de Cobro"):** buscador accesible con `<label className="sr-only">`, pestañas `Créditos` / `Mora` con borde/relleno `#0B5D4B` (reemplazando gradiente púrpura-cian), filtros de estado en chips sobrios, filas de crédito con grilla numérica `tabular-nums` y botón `"Cobrar $XX.XX"` sólido en `#0B5D4B`.
3. **`StaffDeskHome` (`App.tsx` en `Will855/ramiro`):** panel claro para personal que no opera cartera (ej. Oficial de KYC) con rol legible (`STAFF_ROLE_LABELS`) y acceso directo a la Mesa de Control.
4. **`StaffCollectionModal.tsx`:** selector de método (`Efectivo en campo`, `Pago Móvil`, `Transferencia`), cálculo sugerido de cuota, estado de cola offline en `#FCF1DA` sin emojis (`📡`, `✅`).
5. **`AdminBackofficeModal.tsx` (KYC, Pagos, Gamificación y Personal/Permisos RBAC de `Will855/ramiro`):**
   - Contenedor más ancho en desktop (`sm:max-w-2xl`) para revisar comprobantes, fotos de cédula/selfie y la matriz de permisos de `ubii_staff` cómodamente.
   - Reemplazar `prompt()` por un selector/menú inline para otorgar permisos adicionales.
   - Botones por permiso (`Aprobar`, `Rechazar`, `Cambiar rol`) con estilo uniforme, estados `disabled` claros y sin colores neón.

---

## 4. Contrato de preservación funcional (no negociable al implementar)

- Mantener intactos todos los hooks (`useUbiiAuth`, `useUbiiLoans`, `useUbiiTransfers`, `useUbiiAppData`, `useUbiiStaff`) y sus firmas.
- Mantener la persistencia offline-first en Dexie (`localDb.ts`, `syncEngine.ts`) y la limpieza de caché al cerrar sesión.
- Mantener el cálculo de cuotas exclusivamente vía `apiService.getLoanQuote()` (`calculate_ubii_loan_terms()` en Postgres) y el destino de cobro vía `paymentDestination` del backend.
- Respetar al 100% los guardias de permisos por rol (`StaffPermission` y `hasPermission` de `services/permissions.ts`) una vez integrado el PR de `ladyfish`.
