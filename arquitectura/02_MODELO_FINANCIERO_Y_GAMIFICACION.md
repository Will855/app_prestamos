# 02. Modelo Financiero y Motor de Gamificación

## 1. Ciclo de Vida y Máquina de Estados del Microcrédito

Todo préstamo debe transitar por estados finitos y deterministas. Ningún crédito puede saltar de etapa sin cumplir validaciones previas de riesgo y contabilidad.

```mermaid
stateDiagram-v2
    [*] --> Solicitud_Borrador: Cliente simula crédito
    Solicitud_Borrador --> En_Evaluacion: Envío de solicitud
    En_Evaluacion --> Rechazado: Score insuficiente o fraude
    En_Evaluacion --> Aprobado: Aprobación automática o manual
    Aprobado --> Desembolsado: Registro de transferencia bancaria
    Desembolsado --> Activo_Al_Dia: Calendario de cuotas generado
    
    Activo_Al_Dia --> Activo_Al_Dia: Pago de cuota puntual (Suma Puntos)
    Activo_Al_Dia --> En_Mora: Fecha de vencimiento superada (Resta Puntos)
    
    En_Mora --> Activo_Al_Dia: Pago de cuota vencida + recargo
    En_Mora --> Cartera_Castigada: Días de mora exceden límite máximo
    
    Activo_Al_Dia --> Liquidado_Exitoso: Pago de la última cuota
    Liquidado_Exitoso --> Evaluacion_Ascenso: Disparo de Gamificación
    Evaluacion_Ascenso --> [*]: Aumento de Límite de Crédito
```

---

## 2. Definición del Modelo de Gamificación Crediticia

La gamificación no es estética cosmética; es un **modelo de suscripción de riesgo progresivo**. El objetivo es incentivar el pago puntual mediante recompensas tangibles inmediatas (desbloqueo de más capital y mejores plazos) y disuadir el impago mediante penalizaciones de estatus y reducción de cupo.

### A. Entidades del Modelo

1. **Puntaje de Comportamiento (Credit Score Interno):**
   * Escala cuantitativa dinámica (ejemplo: 0 a 1000 puntos).
   * Refleja el historial histórico del cliente dentro de la plataforma.
2. **Racha de Pagos Puntuales (Repayment Streak):**
   * Contador entero de pagos consecutivos realizados en o antes de la fecha límite.
   * La racha actúa como multiplicador de puntos.
3. **Nivel del Prestatario (Credit Tier):**
   * Rango alcanzado que determina el monto máximo prestable (`Sanctioned Limit`).
4. **Límite Aprobado Sincronizado:**
   * El tope financiero oficial registrado en el Core bancario que la PWA lee para limitar el simulador de préstamos.

---

## 3. Matriz de Niveles y Reglas de Transición

| Nivel | Nombre de Nivel | Rango de Crédito | Plazo Máximo | Regla para Ascender | Impacto por Mora (>3 días) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Nivel 1** | **Semilla (Bronce)** | $30 – $50 | 15 a 30 días | Registro completo y validación biométrica | Congelamiento de cuenta |
| **Nivel 2** | **Crecimiento (Plata)** | $100 – $150 | 30 a 45 días | 3 préstamos liquidados sin un solo día de mora | Regreso a Nivel 1 ($30) |
| **Nivel 3** | **Consolidación (Oro)** | $250 – $400 | 45 a 60 días | 5 préstamos consecutivos en Nivel 2 al día | Descenso a Nivel 2 y pérdida de racha |
| **Nivel 4** | **Líder (Platino)** | $500 – $1,000+ | 60 a 90 días | Score superior a 850 pts y 10 créditos perfectos | Descenso inmediato a Nivel 2 |

---

## 4. Reglas Algorítmicas de Ajuste de Límite (Triggers)

### Trigger de Pago Exitoso (`On Loan Repayment`)
* Si la fecha del abono es menor o igual a la fecha de vencimiento (`posting_date <= due_date`):
  * Se incrementa el contador de racha en $+1$.
  * Se asignan puntos base multiplicados por el factor de racha.
  * Si el saldo restante del crédito llega a cero ($0$), se dispara la evaluación de ascenso de nivel.
  * Al ascender de nivel, el Core modifica el documento de límite aprobado del cliente, habilitando de forma inmediata el nuevo monto en la PWA.

### Trigger de Incumplimiento o Atraso (`On Due Date Exceeded`)
* Al cumplirse 24 horas después de la fecha de corte sin registro de pago:
  * El estado del crédito cambia a `En Mora`.
  * La racha de pagos se reinicia automáticamente a cero ($0$).
  * Se aplica una deducción sustancial de puntos en el Score de comportamiento.
  * El límite disponible para futuros créditos queda congelado temporalmente hasta la regularización de la deuda.
