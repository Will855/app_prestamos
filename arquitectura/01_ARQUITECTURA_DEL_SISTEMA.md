# 01. Arquitectura Global y Topología Desacoplada

## 1. Declaración de Propósito y Filosofía del Sistema

El objetivo de esta arquitectura es proveer una plataforma de microcréditos de alta rotación con una experiencia de usuario orientada al consumidor final (inspirada en billeteras digitales y neobancos como Ubii), manteniendo el núcleo financiero, contable y de riesgo en un entorno altamente restringido y aislado.

La regla arquitectónica fundamental de este diseño es el **Desacoplamiento Estricto (Headless Architecture)**:
* El cliente final **nunca interactúa** directamente con el software de administración, ni conoce la estructura de base de datos ni los motores internos.
* El frontend móvil (PWA) actúa como un **cliente no confiable** (*untrusted client*). Toda lógica de negocio crítica, cálculo de cuotas, límites de crédito, evaluación de riesgo y balance de cuentas debe ser validada y calculada exclusivamente en el servidor central (*Single Source of Truth*).

---

## 2. Diagrama de Topología y Fronteras de Confianza

```mermaid
flowchart TD
    subgraph ZONA_NO_CONFIABLE["Zona Pública No Confiable"]
        UserDevice["Dispositivo Móvil del Prestatario (PWA Instalada)"]
    end

    subgraph ZONA_DESMILITARIZADA["Capa de Enrutamiento y Protección (DMZ)"]
        WAF["Web Application Firewall / Reverse Proxy"]
        AuthGateway["Controlador de Acceso y Límites de Tasa (Rate Limiting)"]
    end

    subgraph ZONA_CONFIABLE["Zona Privada Confiable (Core Bancario / LMS)"]
        APIService["Capa de Servicios API REST de Frappe"]
        LendingEngine["Motor de Créditos y Amortización (Frappe Lending)"]
        AccountingEngine["Motor Contable y Libro Mayor (ERPNext)"]
        Database[("Base de Datos Relacional ACID (MariaDB)")]
        CacheStore[("Caché y Colas en Memoria (Redis)")]
    end

    UserDevice -->|"Peticiones HTTPS Cifradas"| WAF
    WAF --> AuthGateway
    AuthGateway -->|"Llamadas API Filtradas y Auditadas"| APIService
    APIService --> LendingEngine
    LendingEngine --> AccountingEngine
    AccountingEngine --> Database
    LendingEngine --> CacheStore
```

---

## 3. Separación de Responsabilidades

### A. Capa de Presentación (PWA Móvil para el Cliente)
1. **Renderizado Visual:** Despliegue de la interfaz estética de neobanco (tarjetas dinámicas, métricas visuales, barras de progreso y modales de recompensa).
2. **Captura de Entrada:** Recolección de datos del solicitante (identificación, monto solicitado, comprobantes fotográficos).
3. **Caché de Interfaz Local:** Almacenamiento local para permitir arranque instantáneo de la aplicación en el dispositivo móvil y persistencia temporal del estado de la interfaz.
4. **Restricción Absoluta:** La PWA **no calcula montos adeudados**, **no calcula intereses**, **no determina ascensos de nivel** ni decide si un crédito es aprobado. Solo muestra los estados dictados por el Core.

### B. Capa de Core Financiero (Frappe Lending + ERPNext)
1. **Motor de Cálculo Financiero:** Generación de tablas de amortización, cálculo de tasas de interés activas, cargos por mora y devengo diario.
2. **Integridad Transaccional:** Registro de asientos de diario contable (*Journal Entries*), conciliación de cobros contra facturas y actualización de saldos de cartera.
3. **Control de Acceso y Auditoría:** Validación estricta de permisos de fila (*Row-Level Security*), asegurando que un prestatario jamás reciba datos pertenecientes a otro usuario.
4. **Motor de Reglas de Gamificación:** Evaluación matemática del comportamiento de pago y ajuste automático de las líneas de crédito.
