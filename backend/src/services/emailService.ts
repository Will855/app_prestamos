import nodemailer from 'nodemailer';
import { config } from '../config/env.js';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter {
  if (!transporter) {
    const transportOptions: nodemailer.TransportOptions = {
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      ignoreTLS: true,
      auth: config.smtp.user ? {
        user: config.smtp.user,
        pass: config.smtp.pass,
      } : undefined,
    } as any;

    transporter = nodemailer.createTransport(transportOptions);
  }
  return transporter!;
}

// Ubii High-Impact Email Template Wrapper
function buildUbiiEmailHtml(title: string, subtitle: string, contentHtml: string): string {
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <style>
    body {
      margin: 0;
      padding: 0;
      background-color: #0B0E14;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #E2E8F0;
      -webkit-font-smoothing: antialiased;
    }
    .wrapper {
      width: 100%;
      max-width: 600px;
      margin: 0 auto;
      background-color: #121824;
      border: 1px solid #1E293B;
      border-radius: 24px;
      overflow: hidden;
      margin-top: 30px;
      margin-bottom: 30px;
    }
    .header {
      background: linear-gradient(135deg, #7B2CBF 0%, #00F0FF 100%);
      padding: 32px 24px;
      text-align: center;
    }
    .brand {
      font-size: 28px;
      font-weight: 900;
      letter-spacing: -0.5px;
      color: #000000;
      margin: 0;
      text-transform: uppercase;
    }
    .header-sub {
      color: #0f172a;
      font-size: 13px;
      font-weight: 600;
      margin-top: 4px;
    }
    .content {
      padding: 32px 24px;
    }
    .card {
      background-color: #1A2234;
      border: 1px solid #2D3748;
      border-radius: 16px;
      padding: 20px;
      margin: 20px 0;
    }
    .badge {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 9999px;
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .badge-purple {
      background-color: rgba(123, 44, 191, 0.2);
      color: #C77DFF;
      border: 1px solid rgba(123, 44, 191, 0.4);
    }
    .badge-emerald {
      background-color: rgba(16, 185, 129, 0.2);
      color: #34D399;
      border: 1px solid rgba(16, 185, 129, 0.4);
    }
    .badge-cyan {
      background-color: rgba(0, 240, 255, 0.2);
      color: #00F0FF;
      border: 1px solid rgba(0, 240, 255, 0.4);
    }
    .badge-amber {
      background-color: rgba(245, 158, 11, 0.2);
      color: #FBBF24;
      border: 1px solid rgba(245, 158, 11, 0.4);
    }
    .amount {
      font-size: 32px;
      font-weight: 900;
      color: #FFFFFF;
      margin: 8px 0;
    }
    .row {
      display: flex;
      justify-content: space-between;
      padding: 8px 0;
      border-bottom: 1px solid rgba(255,255,255,0.06);
      font-size: 13px;
    }
    .row-label {
      color: #94A3B8;
    }
    .row-val {
      color: #FFFFFF;
      font-weight: 600;
    }
    .btn {
      display: block;
      width: 100%;
      box-sizing: border-box;
      text-align: center;
      background: linear-gradient(135deg, #7B2CBF 0%, #00F0FF 100%);
      color: #000000 !important;
      font-weight: 800;
      font-size: 14px;
      padding: 14px 20px;
      border-radius: 14px;
      text-decoration: none;
      margin-top: 24px;
    }
    .footer {
      background-color: #0D121C;
      padding: 24px;
      text-align: center;
      font-size: 11px;
      color: #64748B;
      border-top: 1px solid #1E293B;
    }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      <h1 class="brand">Ubii Lending</h1>
      <div class="header-sub">${escapeHtml(subtitle)}</div>
    </div>
    <div class="content">
      ${contentHtml}
    </div>
    <div class="footer">
      <p style="margin: 0 0 6px 0;"><strong>Ubii Lending Venezuela C.A.</strong></p>
      <p style="margin: 0 0 6px 0;">Crédito Digital Inmediato y Gamificación Financiera</p>
      <p style="margin: 0; font-size: 10px; color: #475569;">Operaciones en moneda nacional regidas por la tasa oficial del Banco Central de Venezuela (BCV). Cumplimiento normativo SUDEBAN.</p>
    </div>
  </div>
</body>
</html>`;
}

export const emailService = {
  /**
   * 1. Plantilla de Bienvenida
   */
  async sendWelcomeEmail(to: string, fullName: string, tierLimit: number = 50.0) {
    const safeName = escapeHtml(fullName);
    const subject = `⚡ ¡Bienvenido a Ubii, ${fullName}! Tu línea Semilla está lista`;
    const content = `
      <div style="text-align: center; margin-bottom: 24px;">
        <span class="badge badge-purple">Bienvenido a la comunidad</span>
        <h2 style="color: #FFFFFF; font-size: 22px; margin: 12px 0 6px 0;">¡Hola ${safeName}!</h2>
        <p style="color: #94A3B8; font-size: 14px; margin: 0;">Tu cuenta de crédito digital Ubii ha sido creada exitosamente.</p>
      </div>

      <div class="card" style="text-align: center;">
        <span style="color: #94A3B8; font-size: 12px; text-transform: uppercase; font-weight: 700;">Línea Semilla Aprobada</span>
        <div class="amount">$${tierLimit.toFixed(2)} USD</div>
        <span class="badge badge-cyan">Nivel 1: Bronce</span>
        <p style="color: #CBD5E1; font-size: 13px; margin: 12px 0 0 0;">
          Puedes disponer de tu microcrédito en cualquier momento vía <strong>Pago Móvil</strong> o <strong>Binance Pay</strong>.
        </p>
      </div>

      <div style="margin: 20px 0;">
        <h3 style="color: #F1F5F9; font-size: 14px; margin-bottom: 12px;">Próximos pasos para subir de nivel:</h3>
        <div class="row">
          <span class="row-label">1. Completa tu verificación KYC</span>
          <span class="row-val" style="color: #00F0FF;">Cédula + Selfie</span>
        </div>
        <div class="row">
          <span class="row-label">2. Solicita tu primer préstamo</span>
          <span class="row-val">Desembolso en 30s</span>
        </div>
        <div class="row">
          <span class="row-label">3. Paga puntualmente tus 3 cuotas</span>
          <span class="row-val" style="color: #34D399;">Ascenso a Plata ($150 USD)</span>
        </div>
      </div>

      <a href="${config.appPublicUrl}" class="btn">Entrar a mi Cuenta Ubii</a>
    `;

    return this.sendMail(to, subject, buildUbiiEmailHtml('Bienvenido a Ubii', 'Crédito Digital Inmediato', content));
  },

  /**
   * 2. Plantilla de Verificación KYC Aprobada
   */
  async sendKycApprovedEmail(to: string, fullName: string, limit: number = 50.0) {
    const safeName = escapeHtml(fullName);
    const subject = `🎉 ¡Identidad Verificada! Tu línea de $${limit.toFixed(2)} USD está activa`;
    const content = `
      <div style="text-align: center; margin-bottom: 24px;">
        <span class="badge badge-emerald">KYC Aprobado al 100%</span>
        <h2 style="color: #FFFFFF; font-size: 22px; margin: 12px 0 6px 0;">¡Felicidades, ${safeName}!</h2>
        <p style="color: #94A3B8; font-size: 14px; margin: 0;">Nuestra mesa de control y cumplimiento ha validado exitosamente tu documento y prueba de vida.</p>
      </div>

      <div class="card" style="text-align: center; border-color: rgba(16, 185, 129, 0.4);">
        <span style="color: #94A3B8; font-size: 12px; text-transform: uppercase; font-weight: 700;">Cupo Disponible Inmediato</span>
        <div class="amount" style="color: #34D399;">$${limit.toFixed(2)} USD</div>
        <span class="badge badge-purple">+50 Puntos de Score Ganados</span>
      </div>

      <div class="card" style="margin-top: 16px;">
        <div class="row">
          <span class="row-label">Estado de Cuenta</span>
          <span class="row-val" style="color: #34D399;">Activa & Verificada</span>
        </div>
        <div class="row">
          <span class="row-label">Puntaje Crediticio</span>
          <span class="row-val">350 Puntos</span>
        </div>
        <div class="row">
          <span class="row-label">Métodos de Desembolso</span>
          <span class="row-val">Pago Móvil / Binance Pay</span>
        </div>
      </div>

      <a href="${config.appPublicUrl}" class="btn">Solicitar Crédito Ahora</a>
    `;

    return this.sendMail(to, subject, buildUbiiEmailHtml('Identidad Aprobada', 'Mesa de Control Ubii', content));
  },

  /**
   * 2.b Plantilla de Verificación KYC Requerida / Rechazada
   */
  async sendKycRejectedEmail(to: string, fullName: string, reason: string) {
    const safeName = escapeHtml(fullName);
    const safeReason = escapeHtml(reason);
    const subject = `⚠️ Actualización sobre tu verificación de identidad Ubii`;
    const content = `
      <div style="text-align: center; margin-bottom: 24px;">
        <span class="badge badge-amber">Acción Requerida</span>
        <h2 style="color: #FFFFFF; font-size: 22px; margin: 12px 0 6px 0;">Estimado(a) ${safeName}</h2>
        <p style="color: #94A3B8; font-size: 14px; margin: 0;">Tu solicitud de verificación requiere una nueva captura de documentos por la siguiente razón:</p>
      </div>

      <div class="card" style="border-color: rgba(245, 158, 11, 0.4); background-color: rgba(245, 158, 11, 0.05);">
        <span style="color: #FBBF24; font-size: 12px; font-weight: 700; text-transform: uppercase;">Motivo de Revisión</span>
        <p style="color: #FFFFFF; font-size: 14px; margin: 8px 0 0 0; line-height: 1.5;">${safeReason}</p>
      </div>

      <div style="margin: 20px 0; font-size: 13px; color: #94A3B8;">
        <p><strong>Consejos para una aprobación rápida:</strong></p>
        <ul>
          <li>Asegúrate de que la foto de tu Cédula no tenga reflejos de luz ni esquinas cortadas.</li>
          <li>Toma la selfie en un lugar bien iluminado sin lentes ni gorra.</li>
        </ul>
      </div>

      <a href="${config.appPublicUrl}" class="btn">Reintentar Verificación</a>
    `;

    return this.sendMail(to, subject, buildUbiiEmailHtml('Verificación Pendiente', 'Mesa de Control Ubii', content));
  },

  /**
   * 3. Comprobante de Desembolso de Crédito
   */
  async sendLoanDisbursementEmail(
    to: string,
    fullName: string,
    loanNumber: string,
    amountUSD: number,
    amountVES: number,
    bcvRate: number,
    termWeeks: number,
    weeklyInstallmentUSD: number
  ) {
    const subject = `⚡ Comprobante de Desembolso: $${amountUSD.toFixed(2)} USD (#${loanNumber})`;
    const content = `
      <div style="text-align: center; margin-bottom: 24px;">
        <span class="badge badge-emerald">Desembolso Exitoso</span>
        <h2 style="color: #FFFFFF; font-size: 22px; margin: 12px 0 6px 0;">¡Fondos Transferidos!</h2>
        <p style="color: #94A3B8; font-size: 14px; margin: 0;">Hemos procesado el desembolso de tu crédito hacia tu cuenta destino.</p>
      </div>

      <div class="card">
        <div class="row">
          <span class="row-label">Número de Préstamo</span>
          <span class="row-val" style="color: #00F0FF;">${escapeHtml(loanNumber)}</span>
        </div>
        <div class="row">
          <span class="row-label">Monto Aprobado (USD)</span>
          <span class="row-val" style="font-size: 16px; color: #34D399;">$${amountUSD.toFixed(2)} USD</span>
        </div>
        <div class="row">
          <span class="row-label">Equivalente en Bolívares (VES)</span>
          <span class="row-val">Bs. ${amountVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })}</span>
        </div>
        <div class="row">
          <span class="row-label">Tasa Oficial BCV Aplicada</span>
          <span class="row-val">Bs. ${bcvRate.toFixed(2)} / USD</span>
        </div>
        <div class="row">
          <span class="row-label">Plazo de Pago</span>
          <span class="row-val">${termWeeks} semanas (cuotas semanales)</span>
        </div>
        <div class="row" style="border-bottom: none;">
          <span class="row-label">Cuota Semanal</span>
          <span class="row-val" style="color: #C77DFF; font-weight: 800;">$${weeklyInstallmentUSD.toFixed(2)} USD / semana</span>
        </div>
      </div>

      <p style="font-size: 12px; color: #94A3B8; text-align: center;">
        Recuerda que cada pago puntual aumenta tu racha y desbloquea el siguiente nivel de cupo.
      </p>

      <a href="${config.appPublicUrl}" class="btn">Ver Cronograma de Pagos</a>
    `;

    return this.sendMail(to, subject, buildUbiiEmailHtml('Comprobante de Crédito', 'Desembolso Inmediato', content));
  },

  /**
   * 4. Recibo de Pago de Cuota
   */
  async sendPaymentReceiptEmail(
    to: string,
    fullName: string,
    installmentNumber: number,
    totalInstallments: number,
    amountUSD: number,
    referenceNumber: string,
    streak: number,
    newScore: number,
    remainingBalanceUSD: number
  ) {
    const safeName = escapeHtml(fullName);
    const safeRef = escapeHtml(referenceNumber);
    const subject = `✅ Recibo de Pago Cuota #${installmentNumber}: Ref ${referenceNumber}`;
    const content = `
      <div style="text-align: center; margin-bottom: 24px;">
        <span class="badge badge-emerald">Pago Conciliado con Éxito</span>
        <h2 style="color: #FFFFFF; font-size: 22px; margin: 12px 0 6px 0;">¡Gracias por tu pago, ${safeName}!</h2>
        <p style="color: #94A3B8; font-size: 14px; margin: 0;">Tu cuota ha sido procesada y acreditada a tu historial.</p>
      </div>

      <div class="card" style="text-align: center;">
        <span style="color: #94A3B8; font-size: 12px; text-transform: uppercase;">Monto Pagado</span>
        <div class="amount" style="color: #34D399;">$${amountUSD.toFixed(2)} USD</div>
        <span class="badge badge-cyan">Cuota ${installmentNumber} de ${totalInstallments}</span>
      </div>

      <div class="card">
        <div class="row">
          <span class="row-label">Número de Referencia</span>
          <span class="row-val">${safeRef}</span>
        </div>
        <div class="row">
          <span class="row-label">Saldo Pendiente del Préstamo</span>
          <span class="row-val">$${remainingBalanceUSD.toFixed(2)} USD</span>
        </div>
        <div class="row">
          <span class="row-label">Racha de Pagos Puntuales</span>
          <span class="row-val" style="color: #C77DFF;">🔥 ${streak} consecutivas</span>
        </div>
        <div class="row" style="border-bottom: none;">
          <span class="row-label">Nuevo Score Crediticio</span>
          <span class="row-val" style="color: #34D399; font-weight: 800;">⚡ ${newScore} Puntos (+25)</span>
        </div>
      </div>

      <a href="${config.appPublicUrl}" class="btn">Abrir Ubii App</a>
    `;

    return this.sendMail(to, subject, buildUbiiEmailHtml('Recibo de Pago', 'Comprobante Digital Ubii', content));
  },

  /**
   * 5. Alerta de Cuota por Vencer (48h antes)
   */
  async sendInstallmentDueAlertEmail(
    to: string,
    fullName: string,
    installmentNumber: number,
    amountUSD: number,
    dueDate: string,
    streak: number
  ) {
    const safeName = escapeHtml(fullName);
    const safeDueDate = escapeHtml(dueDate);
    const subject = `⏰ Recordatorio: Tu cuota #${installmentNumber} de $${amountUSD.toFixed(2)} USD vence pronto`;
    const content = `
      <div style="text-align: center; margin-bottom: 24px;">
        <span class="badge badge-amber">Recordatorio de Pago</span>
        <h2 style="color: #FFFFFF; font-size: 22px; margin: 12px 0 6px 0;">Hola, ${safeName}</h2>
        <p style="color: #94A3B8; font-size: 14px; margin: 0;">Tu próxima cuota de crédito está próxima a su fecha de vencimiento.</p>
      </div>

      <div class="card" style="text-align: center; border-color: rgba(245, 158, 11, 0.4);">
        <span style="color: #94A3B8; font-size: 12px; text-transform: uppercase;">Monto de la Cuota</span>
        <div class="amount" style="color: #FBBF24;">$${amountUSD.toFixed(2)} USD</div>
        <div style="color: #FFFFFF; font-weight: 700; font-size: 14px; margin-top: 4px;">
          Fecha Límite: <span style="color: #00F0FF;">${safeDueDate}</span>
        </div>
      </div>

      <div class="card">
        <p style="color: #CBD5E1; font-size: 13px; margin: 0; line-height: 1.5;">
          🔥 <strong>¡Protege tu racha de ${streak} pagos!</strong> Pagar antes de la fecha límite te otorga <strong>+25 puntos de Score</strong> y te mantiene en camino para subir al siguiente nivel de crédito.
        </p>
      </div>

      <div style="margin: 16px 0; text-align: center; font-size: 12px; color: #94A3B8;">
        Puedes pagar en segundos con <strong>Pago Móvil</strong> o <strong>Binance Pay</strong>.
      </div>

      <a href="${config.appPublicUrl}" class="btn">Pagar Cuota Ahora</a>
    `;

    return this.sendMail(to, subject, buildUbiiEmailHtml('Recordatorio de Cuota', 'Notificación Preventiva Ubii', content));
  },

  /**
   * Internal generic mail dispatcher
   */
  async sendMail(to: string, subject: string, html: string) {
    const mailOptions = {
      from: config.smtp.from,
      to,
      subject,
      html,
    };

    try {
      const info = await getTransporter().sendMail(mailOptions);
      console.log(`[EmailService] Sent "${subject}" to <${to}>: messageId=${info.messageId}`);
      return { success: true, messageId: info.messageId };
    } catch (error: any) {
      console.warn(`[EmailService] Failed to send email to <${to}>:`, error?.message || error);
      // Don't crash request if mailpit is temporarily unreachable, return graceful status
      return { success: false, error: error?.message || 'Error sending email' };
    }
  },
};
