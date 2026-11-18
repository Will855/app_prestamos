# 03. Seguridad, Aislamiento y Modelo de Amenazas (STRIDE)

## 1. Análisis de Amenazas bajo el Modelo STRIDE

En un sistema financiero con frontend móvil desacoplado, cada componente expuesto a la red pública debe considerarse bajo sospecha. A continuación se desglosan las principales amenazas y su mitigación arquitectónica antes de escribir una sola línea de código:

| Vector de Amenaza (STRIDE) | Riesgo en el Negocio | Mitigación Arquitectónica Obligatoria |
| :--- | :--- | :--- |
| **S - Spoofing (Suplantación)** | Un atacante se hace pasar por otro prestatario para solicitar créditos a su nombre o ver su información. | • Sesiones emitidas mediante Tokens criptográficos o Cookies seguras (`HttpOnly`, `Secure`, `SameSite=Strict`).<br>• Vinculación obligatoria de dispositivo y verificación en dos pasos (OTP por SMS/Email) para transacciones críticas. |
| **T - Tampering (Manipulación)** | El cliente intercepta la petición HTTP y altera el monto del préstamo, la tasa de interés o el nivel alcanzado. | • **Regla de Cero Confianza en el Cliente:** La PWA solo envía el identificador de la solicitud y el monto deseado.<br>• Las tasas de interés, plazos permitidos y límites son determinados **únicamente** por el Core según el nivel registrado en la base de datos. |
| **R - Repudiation (Repudio)** | El prestatario afirma que nunca solicitó el préstamo ni aceptó las condiciones de cobro. | • Generación de un registro inmutable de aceptación de contrato digital (estampado de tiempo, dirección IP pública, huella digital del dispositivo y firma electrónica/OTP registrado). |
| **I - Information Disclosure (Fuga de Datos / IDOR)** | Un usuario modifica un número en la URL (ej: `/api/resource/Loan/LOAN-0005` por `LOAN-0004`) y accede a datos de otro cliente. | • **Row-Level Security (RLS) estricto:** El motor de permisos de Frappe debe interceptar cada consulta y validar que el campo `applicant` o `customer` coincida exactamente con el usuario autenticado.<br>• Ofuscación o uso de identificadores UUID opacos para recursos externos. |
| **D - Denial of Service (Denegación)** | Un bot envía miles de solicitudes de crédito simultáneas para saturar el cálculo contable o agotar el cupo de capital. | • Limitación estricta de frecuencia (*Rate Limiting*) en el proxy inverso.<br>• Restricción de estado: Un cliente no puede tener más de una (1) solicitud en estado `En Evaluación` simultáneamente. |
| **E - Elevation of Privilege (Escalamiento)** | El cliente final intenta acceder a las interfaces de administración interna (`/app` o Desk). | • El rol de usuario asignado al cliente debe ser exclusivamente `Customer` / `Website User`.<br>• En el proxy inverso se bloquea el acceso a rutas `/app/*` y herramientas de administración para peticiones originadas desde el dominio público del cliente. |

---

## 2. Flujo de Validación de Peticiones y Control de Acceso

```mermaid
sequenceDiagram
    autonumber
    actor Cliente as Prestatario (PWA Móvil)
    participant Gateway as WAF / Reverse Proxy
    participant Auth as Capa de Autenticación
    participant Core as Motor Financiero (Frappe Lending)
    participant DB as Base de Datos Segura

    Cliente->>Gateway: Solicita ver cuotas de préstamo (con Token de sesión)
    Gateway->>Gateway: Verifica Rate Limiting y reglas Anti-Bot
    Gateway->>Auth: Transmite petición con credenciales seguras
    Auth->>Auth: Valida vigencia de firma del Token y extrae User_ID
    Auth->>Core: Consulta datos con contexto de usuario restringido
    Core->>Core: Inyecta filtro de seguridad: WHERE customer = User_ID
    Core->>DB: Ejecuta consulta SQL con parámetros blindados
    DB-->>Core: Retorna únicamente registros del titular
    Core-->>Gateway: Serializa datos filtrados (sin metadatos internos)
    Gateway-->>Cliente: Respuesta JSON cifrada con datos de sus cuotas
```

---

## 3. Principio de Mínimo Privilegio y Exposición Mínima de Datos

1. **Respuestas Sanitizadas:**
   * La API pública que alimenta la PWA nunca debe exponer campos internos de contabilidad (tales como números de cuenta contable bancaria, costos de fondeo, o notas privadas del analista de riesgo).
   * Se deben definir métodos de API específicos de lectura pública (*Whitelisted Methods*) que construyan una respuesta limpia y empaquetada para el móvil.
2. **Ciclo de Vida de Credenciales Móviles:**
   * Los tokens de acceso de corta duración (Access Tokens) minimizan el impacto en caso de robo o clonación de sesión.
   * La renovación de credenciales (Refresh Tokens) debe requerir validación de huella o PIN local en el dispositivo.
