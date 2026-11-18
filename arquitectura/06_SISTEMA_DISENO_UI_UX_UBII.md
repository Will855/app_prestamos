# 06. Sistema de Diseño UI/UX y Especificación Visual (Estilo Ubii App)

## 1. Filosofía de Diseño y ADN Visual de Ubii

La experiencia de usuario de **Ubii** destaca en el ecosistema fintech por tres pilares fundamentales: **atmósfera oscura de alta gama (Dark-First)**, **contrastes vibrantes con degradados de neón**, y una **sensación táctil inmediata (App-like Feel)** que hace olvidar por completo que el usuario está en una web.

Para que la PWA sea visualmente indistinguible de la app nativa de Ubii, el sistema de diseño se estructura bajo las siguientes directrices:

---

## 2. Tokens de Diseño y Paleta de Colores

```mermaid
flowchart LR
    subgraph FONDOS["Fondos y Superficies"]
        BG_Base["Fondo Base: #0B0E14 (Negro Carbón)"]
        BG_Card["Superficie Tarjetas: #131926 (Gris Azulado Oscuro)"]
        BG_Overlay["Bordes y Líneas: rgba(255, 255, 255, 0.08)"]
    end

    subgraph ACENTOS["Acentos y Gradientes (ADN Ubii)"]
        Grad_Card["Degradado Tarjeta Cupo: Violeta Eléctrico a Índigo Profundo"]
        Grad_Neon["Acento Neón: Turquesa / Cian (#00F2FE) para estados activos"]
        Grad_Level["Acento Gamificación: Oro Metálico / Ámbar para rangos altos"]
    end

    subgraph ESTADOS["Semántica de Crédito"]
        Color_Ok["Al Día / Aprobado: Verde Esmeralda (#10B981)"]
        Color_Warning["Vence Pronto: Amarillo Neón (#F59E0B)"]
        Color_Danger["En Mora / Penalizado: Rojo Carmesí (#EF4444)"]
    end
```

### Reglas de Aplicación Visual
1. **Glassmorphism Selectivo:** Fondo translúcido con desenfoque de fondo (*Backdrop Blur*) únicamente en la barra de navegación inferior y en los modales deslizables.
2. **Esquinas Pronunciadas:** Radio de borde amplio (entre `20px` y `28px`) en tarjetas principales y botones de acción para transmitir modernidad y ergonomía móvil.
3. **Jerarquía Numérica:** Los montos de dinero se muestran en formato extra-grande y negrita (ejemplo: **$ 150.00**), mientras que el símbolo de moneda y decimales tienen una escala ligeramente menor para facilitar la lectura rápida.

---

## 3. Anatomía Pantalla por Pantalla

### Pantalla 1: Home / Dashboard Principal (La Pantalla Insignia de Ubii)
* **Header Superior:**
  * Saludo personalizado con avatar (*"Hola, Carlos"*).
  * Icono de campana de notificaciones con punto luminoso turquesa (para avisos de cuotas o aumentos de nivel).
* **El Widget Héroe (Tarjeta Virtual de Cupo):**
  * Representación visual de una tarjeta bancaria con acabado metálico o degradado morado-azul.
  * Muestra el **Cupo Disponible Actual** con opción de ocultar/mostrar saldo mediante el icono de ojo.
  * Identificador visual del tipo de crédito y número de cuenta de cliente.
* **El Widget de Gamificación (Barra de Nivel):**
  * Insignia del rango actual (ejemplo: `NIVEL 2: PLATA`).
  * Barra de progreso horizontal: *"Te faltan 2 pagos puntuales para desbloquear $250"*.
  * Medidor de salud crediticia: Marcador visual que premia la racha de pagos.
* **Botonera de Acciones Rápidas (Pills de Acción):**
  * 4 accesos directos circulares con micro-animaciones al presionar:
    1. *Solicitar Crédito* (botón destacado con iluminación propia).
    2. *Pagar Cuota*.
    3. *Mis Movimientos*.
    4. *Simulador*.
* **Historial Reciente:**
  * Lista vertical compacta de últimas transacciones (desembolsos recibidos, pagos aplicados y puntos sumados).

---

### Pantalla 2: Simulador y Solicitud de Crédito en 1 Clic
* **Selector Dinámico de Monto:**
  * Barra deslizante (*Slider táctil háptico*) que se mueve suavemente entre el monto mínimo y el tope exacto autorizado por el nivel del usuario.
  * El usuario no puede arrastrar el control más allá de su límite de nivel actual.
* **Selector de Frecuencia de Pago:**
  * Botones tipo chip: *Semanal*, *Quincenal* o *Mensual*.
* **Caja de Desglose Transparente:**
  * Muestra en tiempo real sin recargar la pantalla:
    * Monto solicitado.
    * Tasa y costo financiero.
    * Monto exacto por cuota.
    * Fecha del primer pago.
* **Botón de Confirmación (CTA Principal):**
  * Botón a todo lo ancho de la pantalla: *"Solicitar Desembolso Inmediato"*.
  * Confirmación mediante ingreso de PIN de 4 dígitos o autenticación biométrica del teléfono.

---

### Pantalla 3: Módulo de Cuotas y Pagos
* **Semáforo de Cuotas:**
  * Cada cuota futura se representa como una tarjeta individual numerada (ejemplo: *Cuota 2 de 4*).
  * Indicador de color:
    * Verde: Pagada y conciliada.
    * Azul/Gris: Programada a futuro.
    * Amarillo: Vence en menos de 48 horas.
    * Rojo: Vencida con recargo calculado.
* **Flujo de Pago Asistido:**
  * Al presionar *"Pagar esta cuota"*, se despliega un cajón inferior (*Bottom Sheet*) con los datos de Pago Móvil o cuenta bancaria y un botón de un solo toque: *"Copiar datos de pago"*.
  * Campo para ingresar el número de referencia bancaria o subir comprobante fotográfico.

---

### Pantalla 4: Centro de Gamificación y Niveles
* **Mapa de Niveles (Camino del Prestatario):**
  * Ruta visual tipo "árbol de habilidades" que ilustra los niveles:
    * *Nivel 1: Semilla ($30 - $50)* $\rightarrow$ Bloqueado/Superado.
    * *Nivel 2: Plata ($100 - $150)* $\rightarrow$ Nivel Activo.
    * *Nivel 3: Oro ($250 - $400)* $\rightarrow$ Próximo objetivo.
    * *Nivel 4: Platino ($500 - $1,000+)* $\rightarrow$ Bloqueado con candado brillante.
* **Misiones y Recompensas Activas:**
  * Misión 1: *"Paga antes del viernes"* $\rightarrow$ **+30 Puntos**.
  * Misión 2: *"Completa 3 meses sin mora"* $\rightarrow$ **Desbloquea Nivel Oro**.

---

## 4. Componentes Nativos y Ergonomía Móvil

1. **Barra de Navegación Inferior Flotante (Floating Bottom Bar):**
   * Anclada en la parte baja de la pantalla, adaptada al área segura (*Safe Area*) de iPhones y dispositivos Android modernos sin bordes.
   * 4 secciones: `Inicio`, `Créditos`, `Historial`, `Perfil`.
   * El icono activo se ilumina con el acento neón de la marca.
2. **Cajones Inferiores Deslizables (Bottom Sheets):**
   * Toda acción secundaria (confirmar pago, ver detalles de cuota, cambiar plazo) se abre desde abajo mediante un cajón que se puede cerrar deslizando el pulgar hacia abajo.
3. **Animación de Subida de Nivel (Celebración Gamificada):**
   * Cuando el backend confirma la subida de nivel, la app muestra un modal a pantalla completa con vibración háptica, confeti digital en tonos dorados/violetas y una animación de la tarjeta transformándose en su nuevo color de nivel.

---

## 5. Optimizaciones PWA para Comportarse como App Nativa

* **Bloqueo del Rebote Web:** Desactivación del efecto elástico del navegador (`overscroll-behavior-y: none`) para evitar que la página se sienta como una web convencional.
* **Soporte de Gestos:** Deslizamiento horizontal (*swipe*) entre tarjetas y pestañas.
* **Instalación con 1 Toque:** Detección automática del evento de instalación para mostrar el cartel nativo: *"Agregar a la pantalla de inicio"*.
