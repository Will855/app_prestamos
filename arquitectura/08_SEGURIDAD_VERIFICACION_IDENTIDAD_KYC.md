# Seguridad y Verificación de Identidad en Onboarding Financiero (Ubii Lending)

> **Fecha:** 2026-11-04  
> **Estado:** 🔴 REQUERIMIENTO CRÍTICO DE SEGURIDAD (Alta Prioridad)  
> **Categoría:** Ciberseguridad, Prevención de Fraude, Cumplimiento FinTech / AML / KYC  
> **Proyecto:** Ubii Lending (Plataforma Desacoplada de Crédito Gamificado)

---

## 1. Declaración del Problema y Diagnóstico de Riesgo

En cualquier aplicación financiera (*FinTech*), la **confianza, la integridad de los datos y el no-repudio** son la base existencial del negocio. Un flujo de registro donde el usuario ingresa cédula, teléfono o nombre sin una **verificación criptográfica y documental en tiempo real** abre vectores de ataque letales que destruyen la viabilidad económica y legal del sistema:

### Vectores de Ataque Inmediatos sin Verificación:
1. **Suplantación de Identidad (*Identity Theft / Impersonation*):**
   * Cualquier atacante puede registrar la Cédula y nombre de un tercero (obtenidos de bases de datos públicas o filtradas) y solicitar préstamos a nombre de esa víctima.
   * La víctima nunca se entera hasta que cae en mora o es reportada, destruyendo la reputación de la plataforma.
2. **Ataques Sybil / Granjas de Cuentas Falsas (*Account Farming*):**
   * Automatización mediante bots de cientos de registros con números prepago descartables o inventados para drenar el cupo inicial promocional ($50 USD por cuenta).
3. **Imposibilidad Legal de Cobranza (Pérdida de No-Repudio):**
   * Ante tribunales o entes regulatorios, un contrato digital sin prueba fehaciente de consentimiento (OTP verificado, biometría o firma electrónica) es legalmente nulo. El prestatario puede simplemente alegar: *"Yo nunca abrí esa cuenta, alguien usó mi cédula"*.
4. **Riesgo Regulatorio y Sanciones (SUDEBAN / UIF / GAFI):**
   * Las leyes contra la Delincuencia Organizada y Financiamiento al Terrorismo exigen la identificación fehaciente del beneficiario final (*Know Your Customer - KYC*). Operar sin verificación expone a sanciones penales y administrativas inmediatas.

---

## 2. Principios de Seguridad de Grado Financiero

Para que la aplicación sea robusta, auditable y segura, el proceso de alta debe regirse por los siguientes principios:

```
           [ SEGURIDAD DE GRADO FINANCIERO ]
   ┌───────────────────────┬────────────────────────┐
   │  Principio Cero       │   Diligencia Debida    │
   │  "Zero Trust"         │   (KYC Progresivo)     │
   ├───────────────────────┼────────────────────────┤
   │  Titularidad Cruzada  │   Defensa en           │
   │  (Cédula = Tel = Banco│   Profundidad (Capas)  │
   └───────────────────────┴────────────────────────┘
```

1. **Titularidad Cruzada Obligatoria (*Match Tripartito*):**
   * La **Cédula de Identidad** registrada debe coincidir con la titularidad de la **Línea Telefónica** (SIM) y con la titularidad de la **Cuenta Bancaria / Pago Móvil** donde se desembolsará el crédito. No se permite desembolsar a cuentas de terceros bajo ninguna circunstancia.
2. **Defensa en Profundidad (*Defense in Depth*):**
   * No depender de una sola barrera. Se combinan factores de **posesión** (código OTP en teléfono/email), factores de **conocimiento** (clave/PIN seguro) y factores de **inherencia** (biometría y prueba de vida).
3. **Idoneidad Progresiva del Riesgo (*Progressive KYC*):**
   * La fricción de verificación se dosifica según el monto del crédito para no matar la conversión, pero **el Nivel 1 nunca opera sin verificación de canal y titularidad**.

---

## 3. Arquitectura de Verificación de Identidad por Capas

```mermaid
sequenceDiagram
    autonumber
    actor U as Usuario (PWA)
    participant API as Edge API / Supabase
    participant SMS as Gateway SMS/WhatsApp
    participant REG as Validador CNE/SENIAT
    participant BIO as Proveedor Biometría/OCR
    participant CORE as Frappe Core / PostgreSQL

    Note over U,API: CAPA 1: Posesión del Canal
    U->>API: Ingresa Cédula (V/E) + Teléfono Celular
    API->>REG: Validar Algoritmo y Cruzar Cédula vs Padrón
    REG-->>API: Cédula Válida + Nombre Oficial
    API->>SMS: Despachar Código OTP (6 dígitos, expira en 180s)
    SMS-->>U: Recibe SMS / WhatsApp con código
    U->>API: Ingresa Código OTP
    API->>API: Verificar Hash de OTP + Rate Limiting

    Note over U,API: CAPA 2: Contraseña y Huella de Dispositivo
    U->>API: Define Contraseña + Envia Device Fingerprint
    API->>API: Evalúa Reputación de IP, VPN/Proxy y Unicidad de Dispositivo

    Note over U,API: CAPA 3: KYC Progresivo (Según Tier)
    alt Nivel 1 (Semilla $30-$50)
        API->>CORE: Crear Perfil con Estado "Verificado Básico"
    else Nivel 2+ (Plata, Oro, Platino)
        U->>BIO: Captura de Cédula (OCR) + Selfie (Liveness)
        BIO-->>API: Match Facial 99.2% + Prueba de Vida Aprobada
        API->>CORE: Perfil con Estado "Verificado Biométrico"
    end

    Note over U,API: CAPA 4: Verificación de Desembolso
    U->>API: Solicita Retiro vía Pago Móvil
    API->>API: Verificar que Teléfono y Cédula de Pago Móvil sean idénticos al usuario
    API->>CORE: Desembolso Seguro Autorizado
```

---

## 4. Detalle Técnico de Cada Capa de Verificación

### Capa 1: Verificación de Canales de Comunicación (OTP Telefónico y Email)
* **SMS / WhatsApp Business OTP:**
  * Al ingresar el número telefónico (ej. `0412-1234567`), el backend genera un código criptográficamente seguro de 6 dígitos:
    $$\text{OTP} = \text{CSPRNG}(100000, 999999)$$
  * Se almacena su hash SHA-256 en Redis o PostgreSQL con TTL de 3 minutos.
  * **Reglas Anti-Abuso:**
    * Máximo 3 intentos por código.
    * Bloqueo temporal de 15 minutos tras 5 envíos consecutivos al mismo número (mitigación de costes de SMS y ataques de saturación).
* **Verificación de Email:**
  * Envío de enlace de confirmación o código OTP al correo electrónico.

### Capa 2: Validación Algorítmica y Cotejo con Fuentes Oficiales
* **Validación de Cédula:**
  * Algoritmo de integridad numérica de la Cédula venezolana (longitud entre 6 y 9 dígitos, formato `V` o `E`).
* **Cotejo Automatizado con Registro Público (CNE / SENIAT RIF):**
  * Cuando el usuario ingresa su Cédula, el sistema consulta de forma interna el padrón electoral público o el portal de consulta de RIF.
  * **Regla de Consistencia:** Si el usuario ingresa `Carlos Mendoza` pero el padrón para esa cédula reporta `José Antonio Pérez`, la solicitud se bloquea por intento de suplantación.

### Capa 3: Huella Digital del Dispositivo y Detección de Fraude (*Device Fingerprinting*)
* **Identificador de Dispositivo (*Canvas, WebGL, AudioContext, Screen Resolution*):**
  * Generación de un *Device Hash* único en el cliente.
  * **Regla de Máximo 1 Cuenta por Dispositivo:** Un mismo teléfono físico no puede registrar múltiples cuentas prestatarias, erradicando granjas de bots y cuentas clonadas.
* **Detección de Conexiones Sospechosas:**
  * Bloqueo o advertencia si el registro proviene de redes Tor, Proxies abiertos o VPNs comerciales con IP anómala.

### Capa 4: KYC Biométrico y Prueba de Vida (*Liveness Detection*)
* **Captura guiada de Documento de Identidad:**
  * Lectura OCR de la cédula física con validación de hologramas y microtexto.
* **Selfie con Prueba de Vida Pasiva/Activa:**
  * Detección de parpadeo, giro de cabeza y textura 3D para evitar fotos de pantallas o impresiones en papel (*Anti-Spoofing*).
  * Comparación facial algorítmica (*Face Matching*) entre la foto de la cédula y la selfie del usuario con umbral de coincidencia $\ge 95\%$.

### Capa 5: Candado Bancario de Desembolso (Titularidad Estricta)
* **Pago Móvil:**
  * El sistema solo permite desembolsos a un Pago Móvil cuyo número de cédula destino sea **idéntico al de la cuenta registrada**.
  * Si un usuario `V-28.123.456` intenta registrar el Pago Móvil de su amigo o familiar `V-19.876.543`, la transacción es rechazada automáticamente por el motor de riesgo.

---

## 5. Arquitectura de Verificación Manual y Captura con Cámara (Estilo Binance)

Para conciliar la alta seguridad con la simplicidad operativa, se adopta el **modelo de mesa de control manual utilizado por plataformas como Binance y Neobancos internacionales**:

```
[ Usuario en PWA ]
       │
       ├── Paso 1: Posesión de canal verificada por código OTP de 6 dígitos
       ├── Paso 2: Permisos de cámara solicitados (WebRTC getUserMedia)
       │     ├── Foto Anverso de Cédula (Marco rectangular con guía)
       │     └── Selfie Biométrica en Vivo (Marco ovalado para rostro)
       │
       ▼ (Envío cifrado a Supabase)
[ Cola de Verificación: ubii_kyc_verifications ]
       │   Estado inicial: 'pending_review' (Línea crediticia suspendida)
       │
       ▼
[ Pantalla de Espera del Usuario (Estilo Binance) ]
       │   "Verificación de Identidad en Revisión"
       │   Checklist visual de validación + tiempo estimado (5 a 15 min)
       │
       ▼ (Revisión de Cumplimiento)
[ Mesa de Control / Back-Office ]
       │   Analista de riesgo coteja la foto de la cédula vs la selfie
       │   Acción: approve_ubii_kyc() o reject_ubii_kyc()
       │
       ▼ (Aprobación)
[ Activación de Crédito y Sincronización con Frappe Core ]
       └── Se libera el cupo Semilla ($50 USD) y se crea el Customer en Frappe Core
```

### Ventajas de este Enfoque:
1. **Cero Dependencia de Terceros Costosos:** No requiere contratar SaaS externos de KYC por API en fases tempranas.
2. **Control Humano Impecable:** Un analista de riesgo valida visualmente que la selfie coincida con la cédula y que el documento no sea un montaje.
3. **Experiencia de Usuario Transparente:** El cliente comprende que está interactuando con una institución seria que protege sus fondos, similar al onboarding de Binance o Zinli.

---

## 6. Matriz de Requisitos de Seguridad por Nivel (Tier)

| Nivel de Crédito | Cupo Aprobado | Requisitos Mínimos de Verificación Obligatorios |
| :--- | :---: | :--- |
| **Nivel 1: Semilla (Bronce)** | $30 - $50 USD | • Teléfono verificado por OTP (SMS/WhatsApp)<br>• Email verificado por OTP<br>• Cédula cotejada contra CNE/SENIAT<br>• Device Fingerprint único (1 cuenta por teléfono)<br>• Titularidad bancaria estricta de Pago Móvil |
| **Nivel 2: Crecimiento (Plata)** | $100 - $150 USD | • Todo lo anterior<br>• Foto de Cédula de Identidad con OCR<br>• Historial de 3 pagos consecutivos puntuales |
| **Nivel 3: Consolidación (Oro)** | $250 - $400 USD | • Todo lo anterior<br>• Biometría facial con prueba de vida (*Liveness Detection*)<br>• Selfie matching contra documento oficial |
| **Nivel 4: Líder (Platino)** | $500 - $1,000+ USD | • Todo lo anterior<br>• Comprobante de actividad económica o ingresos<br>• Verificación manual o scoring de riesgo avanzado |

---

## 6. Plan de Implementación Inmediato en la PWA y Supabase

1. **Paso 1 (Inmediato):** Agregar pantalla de **Validación de Código OTP de 6 dígitos** en el flujo de registro de la PWA entre el ingreso de datos y la activación de la cuenta.
2. **Paso 2:** Crear tabla `ubii_otp_codes` en Supabase con expiración automática (TTL), intentos fallidos máximos y política RLS.
3. **Paso 3:** Enforzar en la base de datos la regla de que el teléfono de desembolso (`disbursement_phone`) sea idéntico al teléfono verificado del perfil.
4. **Paso 4:** Conectar el servicio de envío de OTP (Twilio, WhatsApp Cloud API o SMS Gateway local) con fallback por correo electrónico.

---

> [!IMPORTANT]
> **Conclusión de Seguridad:** Un producto crediticio que no verifica fehacientemente la identidad en el registro no es una entidad financiera, sino un blanco fácil para el fraude masivo. Esta arquitectura de capas garantiza que cada dólar desembolsado esté respaldado por un titular real, localizable y legalmente comprometido.
