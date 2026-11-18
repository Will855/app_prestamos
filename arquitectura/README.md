# Especificación Arquitectónica: Plataforma de Microcréditos Gamificados (Ubii-Style)

Este repositorio de documentos contiene el diseño teórico, funcional y de seguridad para la plataforma de microcréditos móviles, desacoplando un frontend instalable en teléfonos (PWA) de un núcleo financiero de alta seguridad (Frappe Lending + ERPNext).

---

## Estructura de Documentos de Arquitectura

1. **[01. Arquitectura Global y Topología Desacoplada](01_ARQUITECTURA_DEL_SISTEMA.md)**
   * Separación física entre la app del prestatario y el Core bancario.
   * Diagrama de componentes y fronteras de confianza (*Trust Boundaries*).
   * Responsabilidades del cliente vs. servidor.

2. **[02. Modelo Financiero y Motor de Gamificación](02_MODELO_FINANCIERO_Y_GAMIFICACION.md)**
   * Máquina de estados determinista de un préstamo.
   * Modelo de puntos (Score), rachas de pago y niveles progresivos (Bronce a Platino).
   * Sincronización automática de límites de crédito en tiempo real.

3. **[03. Seguridad, Aislamiento y Modelo de Amenazas](03_SEGURIDAD_Y_AMENAZAS.md)**
   * Matriz STRIDE aplicada a microcréditos móviles.
   * Mitigación de fugas de datos (IDOR) mediante Row-Level Security (RLS).
   * Protección de credenciales y bloqueo de acceso administrativo para clientes.

4. **[04. Casos Borde, Concurrencia y Consistencia](04_CASOS_BORDE_Y_CONSISTENCIA.md)**
   * Prevención de dobles desembolsos mediante Claves de Idempotencia.
   * Bloqueo pesimista en base de datos para evitar exceder cupos en paralelo.
   * Manejo de fallas de red, estados offline y conciliación de pagos asíncronos.

5. **[05. Integración con Supabase y Despliegue en VPS](05_INTEGRACION_SUPABASE_Y_VPS.md)**
   * Sincronización en tiempo real vía WebSockets / Supabase Realtime (< 50ms).
   * Convivencia limpia entre Supabase (PostgreSQL) y Frappe Lending (Core Privado).
   * Topología de red de contenedores Docker en VPS con cero exposición de puertos administrativos.

6. **[06. Sistema de Diseño UI/UX y Especificación Visual (Estilo Ubii)](06_SISTEMA_DISENO_UI_UX_UBII.md)**
   * ADN visual estilo Ubii App: Dark-mode de alta gama, degradados violeta/cian y glassmorphism.
   * Anatomía detallada de pantallas: Home con tarjeta de cupo, simulador dinámico, semáforo de cuotas y árbol de niveles.
   * Ergonomía PWA: Barra flotante inferior, cajones deslizables (*Bottom Sheets*) y optimización para sentirse como app nativa.

7. **[07. Base de Datos y Proceso de Registro (Supabase + Ubii)](07_BASE_DE_DATOS_Y_REGISTRO_SUPABASE.md)**
   * Esquema relacional en PostgreSQL (`ubii_profiles`, `ubii_credit_lines`, `ubii_loans`, `ubii_installments`, `ubii_payments`, `ubii_transactions`).
   * Stored Procedures atómicos (`register_ubii_user`, `lookup_ubii_login`, `get_ubii_user_data`, `request_ubii_loan`, `pay_ubii_installment`).
   * Flujo de onboarding venezolano (Cédula V/E, teléfono móvil, KYC express y aprobación inmediata de Nivel 1 Semilla).

8. **[08. Seguridad y Verificación de Identidad (KYC / Anti-Fraude)](08_SEGURIDAD_VERIFICACION_IDENTIDAD_KYC.md)**
   * Análisis de vectores de ataque en registro (suplantación, ataques Sybil, granjas de bots, pérdida de no-repudio).
   * Arquitectura de 5 capas: Posesión de canal (OTP SMS/WhatsApp), consulta registral CNE/SENIAT, huella de dispositivo (Device Fingerprinting), KYC biométrico con prueba de vida y candado de titularidad bancaria.
   * Matriz de diligencia debida progresiva por nivel crediticio.
