# 04. Casos Borde, Concurrencia y Consistencia Transaccional

## 1. El Peligro del Doble Desembolso y Condiciones de Carrera

En aplicaciones de préstamos móviles, uno de los errores arquitectónicos más graves es la **condición de carrera** (*race condition*), donde un usuario con conectividad intermitente presiona dos veces seguidas el botón "Aceptar Préstamo" o envía solicitudes simultáneas desde dos dispositivos distintos.

### Mitigación por Clave de Idempotencia (*Idempotency Key*)
* Toda petición que implique creación de deuda o registro de pago debe incluir una **clave de idempotencia** generada en el dispositivo móvil (un identificador único UUIDv4).
* El Core bancario registra la clave en memoria atómica (Redis) antes de procesar la solicitud:
  * Si llega una segunda petición con la misma clave mientras la primera está en curso, es rechazada de inmediato.
  * Si la transacción ya concluyó, el servidor retorna el resultado previo sin crear un nuevo préstamo ni duplicar cargos.

```mermaid
sequenceDiagram
    autonumber
    actor Cliente as Usuario Móvil
    participant Gateway as API Gateway
    participant Lock as Gestor de Bloqueo Atómico (Redis)
    participant Core as Motor Contable (Frappe/DB)

    Cliente->>Gateway: Solicitar Desembolso ($50) con Clave_Idempotencia_A1
    Gateway->>Lock: Adquirir candado atómico para Clave_A1
    Lock-->>Gateway: Candado otorgado con éxito
    Gateway->>Core: Inicia transacción contable y creación de préstamo
    
    Note over Cliente,Gateway: Red celular parpadea. Usuario presiona el botón nuevamente
    Cliente->>Gateway: Reintento con misma Clave_Idempotencia_A1
    Gateway->>Lock: Intentar adquirir candado para Clave_A1
    Lock-->>Gateway: ERROR: Transacción en proceso (Candado Ocupado)
    Gateway-->>Cliente: Notificación de espera (Operación en proceso)
    
    Core-->>Gateway: Préstamo creado y desembolsado exitosamente
    Gateway->>Lock: Libera candado y cachea respuesta final para Clave_A1
    Gateway-->>Cliente: Confirmación de Desembolso Exitoso
```

---

## 2. Bloqueo Pesimista en el Límite de Crédito (*Credit Limit Locking*)

Para evitar que un usuario solicite dos créditos simultáneos que sumados superen su límite permitido de nivel:
1. Al momento de iniciar una solicitud de crédito, el backend ejecuta un **bloqueo a nivel de fila (*Pessimistic Row Lock*)** sobre el registro del cliente en la base de datos relacional.
2. Durante los milisegundos que dura la evaluación y creación del registro, ninguna otra transacción puede leer un saldo disponible obsoleto.
3. El saldo restante disponible se calcula como:
   $$\text{Cupo Disponible} = \text{Límite del Nivel} - \sum(\text{Préstamos Activos}) - \sum(\text{Solicitudes en Tránsito})$$

---

## 3. Manejo de Fallas de Red y Estados Fuera de Línea (PWA)

Las conexiones celulares de los usuarios sufren caídas frecuentes en el transporte público o zonas de baja cobertura.

### Principios de Tolerancia a Fallas en el Cliente
1. **No asumir éxito prematuro:** La PWA **nunca debe actualizar optimísticamente** el saldo en la pantalla ni mostrar animaciones de nivel superado hasta recibir el código de confirmación del servidor.
2. **Estados Transitorios Claros:** Si una petición de pago o solicitud queda sin respuesta por caída de red, la interfaz debe mostrar un estado visual de:
   * `Verificando con el banco...` en lugar de marcarlo como fallido o aprobado.
3. **Mecanismo de Consulta de Estado (*Polling Inteligente*):**
   * Al recuperar la conexión a internet, la PWA envía una consulta de estado usando la misma clave de idempotencia previa para verificar si el servidor completó o no la operación pendiente.

---

## 4. Desfase en Conciliación de Pagos (Pago Móvil / Transferencias)

En modelos de crédito de consumo masivo, los clientes pagan mediante transferencias interbancarias o pagos móviles instantáneos:
* **El Reto:** El usuario reporta el pago en la app enviando el número de referencia, pero la confirmación bancaria puede tardar segundos o minutos en conciliarse.
* **La Solución Arquitectónica:**
  * El pago entra en estado provisional `Pago en Verificación`.
  * La gamificación **no otorga puntos ni sube el nivel** hasta que la conciliación bancaria pase a estado `Confirmado/Conciliado` en el Core de ERPNext.
  * Si el pago se confirma con éxito después de la fecha de corte debido a demoras de la pasarela bancaria, el sistema debe registrar la fecha efectiva en que el cliente realizó la operación para no penalizar injustamente su racha de pagos puntuales.
