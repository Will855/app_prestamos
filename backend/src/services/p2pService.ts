import { query } from '../config/db.js';
import { emailService, escapeHtml } from './emailService.js';
import { RecipientProfile, P2PTransferResult } from '../types/index.js';
import { AppError } from '../middlewares/errorHandler.js';
import { AuthenticatedActor } from '../middlewares/auth.js';

function maskPhone(phone: string | null | undefined): string {
  const s = String(phone || '').trim();
  if (s.length <= 6) return '***';
  return `${s.slice(0, 4)}***${s.slice(-3)}`;
}

function maskEmail(email: string | null | undefined): string {
  const s = String(email || '').trim();
  const atIdx = s.indexOf('@');
  if (atIdx <= 1) return '***';
  return `${s.slice(0, 2)}***${s.slice(atIdx)}`;
}

export const p2pService = {
  /**
   * Búsqueda en tiempo real del beneficiario por Cédula, Teléfono o Correo
   * Soporta formatos venezolanos exactos (V/E, teléfono nacional 04XX / +58, email)
   */
  async lookupRecipient(identifier: string): Promise<RecipientProfile> {
    if (!identifier || !identifier.trim()) {
      throw new AppError('Identificador requerido para la búsqueda.', 400);
    }

    const raw = identifier.trim();
    const cleanLower = raw.toLowerCase();
    const isEmail = cleanLower.includes('@');
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);

    // Cédula pattern like V-12345678, E-12345678, V12345678, E84123456, V 12.345.678
    const cedulaMatch = raw.match(/^([VEJGJvejg])[-.\s]?([0-9]{1,3}(?:\.?[0-9]{3})*|[0-9]{5,10})$/);

    let cedulaType: string | null = null;
    let cedulaNumber: string | null = null;

    if (cedulaMatch) {
      cedulaType = cedulaMatch[1].toUpperCase();
      cedulaNumber = cedulaMatch[2].replace(/\D/g, '');
    }

    const digitsOnly = raw.replace(/\D/g, '');

    let sql: string;
    let params: any[];

    if (isUuid) {
      sql = `
        SELECT id, full_name, cedula_type, cedula_number, phone, email, kyc_status
        FROM public.ubii_profiles
        WHERE id = $1
        LIMIT 1
      `;
      params = [raw];
    } else if (isEmail) {
      sql = `
        SELECT id, full_name, cedula_type, cedula_number, phone, email, kyc_status
        FROM public.ubii_profiles
        WHERE LOWER(email) = $1
        LIMIT 1
      `;
      params = [cleanLower];
    } else if (cedulaType && cedulaNumber) {
      sql = `
        SELECT id, full_name, cedula_type, cedula_number, phone, email, kyc_status
        FROM public.ubii_profiles
        WHERE cedula_type = $1 AND cedula_number = $2
        LIMIT 1
      `;
      params = [cedulaType, cedulaNumber];
    } else if (digitsOnly.length >= 10) {
      // Teléfono venezolano exacto normalizado (04XX o 584XX, sin comodin LIKE %)
      const last10 = digitsOnly.slice(-10);
      const localPhone = '0' + last10;
      sql = `
        SELECT id, full_name, cedula_type, cedula_number, phone, email, kyc_status
        FROM public.ubii_profiles
        WHERE phone = $1
           OR phone = $2
           OR public.normalize_ubii_phone(phone) = $2
           OR public.normalize_ubii_cedula(cedula_number) = public.normalize_ubii_cedula($3)
        ORDER BY (CASE WHEN phone = $1 THEN 1 WHEN phone = $2 THEN 2 ELSE 3 END)
        LIMIT 1
      `;
      params = [raw, localPhone, digitsOnly];
    } else {
      // Dígitos de cédula directa o coincidencia exacta
      sql = `
        SELECT id, full_name, cedula_type, cedula_number, phone, email, kyc_status
        FROM public.ubii_profiles
        WHERE public.normalize_ubii_cedula(cedula_number) = public.normalize_ubii_cedula($1)
           OR (cedula_type || '-' || cedula_number) = UPPER($2)
           OR (cedula_type || cedula_number) = UPPER($2)
           OR phone = $2
           OR LOWER(email) = $3
        ORDER BY (CASE WHEN public.normalize_ubii_cedula(cedula_number) = public.normalize_ubii_cedula($1) THEN 1 ELSE 2 END)
        LIMIT 1
      `;
      params = [digitsOnly, raw, cleanLower];
    }

    const result = await query(sql, params);

    if (result.rowCount === 0) {
      throw new AppError('No se encontró ningún usuario de Ubii con esos datos.', 404);
    }

    const user = result.rows[0];

    return {
      id: user.id,
      fullName: user.full_name,
      cedula: `${user.cedula_type}-${user.cedula_number}`,
      phone: maskPhone(user.phone),
      email: maskEmail(user.email),
      isVerified: user.kyc_status === 'approved',
    };
  },

  /**
   * Transferencia bimonetaria atómica P2P mediante Stored Procedure ACID con bloqueo pesimista,
   * verificación de idempotencia, prevención de sobregiro y validación de límites de Tier.
   */
  async transferFunds(
    senderProfileId: string,
    recipientProfileId: string,
    amountUSD: number,
    note?: string,
    idempotencyKey?: string
  ): Promise<P2PTransferResult> {
    if (!senderProfileId || !recipientProfileId) {
      throw new AppError('senderProfileId y recipientProfileId son obligatorios.', 400);
    }

    const amount = Number(Number(amountUSD).toFixed(2));
    if (isNaN(amount) || amount <= 0) {
      throw new AppError('El monto a transferir debe ser un número mayor a 0 USD.', 400);
    }

    if (senderProfileId === recipientProfileId) {
      throw new AppError('No puedes realizar una transferencia a ti mismo.', 400);
    }

    let rpcResult: any;
    try {
      // Invocación del Stored Procedure Atómico ACID transfer_ubii_balance
      const dbRes = await query(
        `SELECT public.transfer_ubii_balance($1, $2, $3, $4, $5) as result`,
        [senderProfileId, recipientProfileId, amount, note || null, idempotencyKey || null]
      );
      rpcResult = dbRes.rows[0]?.result;
    } catch (err: any) {
      const msg = err.message || 'Error al ejecutar la transferencia P2P.';
      throw new AppError(msg, 400);
    }

    if (!rpcResult || !rpcResult.success) {
      throw new AppError('No se pudo completar la transferencia.', 400);
    }

    const transferRef = rpcResult.transferNumber || rpcResult.transferRef;
    const amountVES = Number(rpcResult.amountVes ?? rpcResult.amountVES);
    const bcvRate = Number(rpcResult.bcvRate);
    const recipient = rpcResult.recipient || {};

    // Envío asíncrono de comprobantes por correo (no bloquea la respuesta HTTP)
    (async () => {
      try {
        const usersRes = await query(
          `SELECT id, full_name, email FROM public.ubii_profiles WHERE id IN ($1, $2)`,
          [senderProfileId, recipient.id || recipientProfileId]
        );
        const sender = usersRes.rows.find((u) => u.id === senderProfileId);
        const recUser = usersRes.rows.find((u) => u.id !== senderProfileId);

        if (sender?.email && !rpcResult.idempotent) {
          const safeRecipientName = escapeHtml(recipient.name || recUser?.full_name || 'Usuario Ubii');
          const safeRef = escapeHtml(transferRef);
          await emailService.sendMail(
            sender.email,
            `Comprobante de Envío P2P: $${amount.toFixed(2)} USD`,
            `<div style="font-family: sans-serif; background: #0B0E14; color: #fff; padding: 24px; border-radius: 16px;">
              <h2 style="color: #00F0FF;">Transferencia P2P Exitosa</h2>
              <p>Has transferido <strong>$${amount.toFixed(2)} USD</strong> (Bs. ${amountVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })}) a <strong>${safeRecipientName}</strong>.</p>
              <p><strong>Referencia:</strong> ${safeRef}</p>
              <p><strong>Tasa BCV Oficial:</strong> Bs. ${bcvRate.toFixed(2)} / USD</p>
            </div>`
          );
        }

        if (recUser?.email && !rpcResult.idempotent) {
          const safeSenderName = escapeHtml(sender?.full_name || 'Un usuario de Ubii');
          const safeRef = escapeHtml(transferRef);
          await emailService.sendMail(
            recUser.email,
            `Recibiste $${amount.toFixed(2)} USD de ${sender?.full_name || 'un usuario de Ubii'}`,
            `<div style="font-family: sans-serif; background: #0B0E14; color: #fff; padding: 24px; border-radius: 16px;">
              <h2 style="color: #34D399;">Pago P2P Recibido</h2>
              <p><strong>${safeSenderName}</strong> te ha transferido <strong>$${amount.toFixed(2)} USD</strong> (Bs. ${amountVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })}).</p>
              <p><strong>Referencia:</strong> ${safeRef}</p>
              <p>Tu nuevo cupo disponible ha sido acreditado de inmediato.</p>
            </div>`
          );
        }
      } catch (emailErr) {
        console.error('P2P Receipt Email Dispatch Error:', emailErr);
      }
    })();

    return {
      transferRef,
      transferNumber: transferRef,
      amountUSD: amount,
      amountVES,
      bcvRate,
      feeUSD: Number(rpcResult.feeUsd || 0),
      sender: { id: senderProfileId, name: rpcResult.sender?.name || 'Tú' },
      recipient: {
        id: recipient.id || recipientProfileId,
        name: recipient.name || 'Destinatario',
        ci: recipient.ci,
        phone: recipient.phone,
      },
      newAvailableLimit: rpcResult.newAvailableLimit ? Number(rpcResult.newAvailableLimit) : undefined,
      idempotent: Boolean(rpcResult.idempotent),
      transferredAt: rpcResult.createdAt || new Date().toISOString(),
    };
  },

  /**
   * Generar solicitud de cobro por QR (create_ubii_payment_request)
   * Desglose bimonetario USD / Bs. (tasa BCV) y código QR dinámico
   */
  async createPaymentRequest(
    profileId: string,
    amountUSD: number,
    concept?: string,
    expiresInMinutes?: number
  ) {
    if (!profileId) {
      throw new AppError('profileId es obligatorio.', 400);
    }
    const amount = Number(Number(amountUSD).toFixed(2));
    if (isNaN(amount) || amount <= 0) {
      throw new AppError('El monto del cobro debe ser mayor a 0 USD.', 400);
    }

    const rpcRes = await query(
      `SELECT public.create_ubii_payment_request($1, $2, $3, $4) as result`,
      [profileId, amount, concept || 'Cobro de fondos', expiresInMinutes || 1440]
    );

    const result = rpcRes.rows[0]?.result;
    if (!result || !result.success) {
      throw new AppError('No se pudo generar la solicitud de cobro.', 400);
    }

    return result;
  },

  /**
   * Liquidar solicitud de cobro por QR (fulfill_ubii_payment_request)
   * Liquidación atómica pesimista FOR UPDATE con prevención de auto-pago, sobregiro y deadlocks
   */
  async fulfillPaymentRequest(requestId: string, payerProfileId: string) {
    if (!requestId || !payerProfileId) {
      throw new AppError('requestId y payerProfileId son obligatorios.', 400);
    }

    const rpcRes = await query(
      `SELECT public.fulfill_ubii_payment_request($1, $2) as result`,
      [requestId, payerProfileId]
    );

    const result = rpcRes.rows[0]?.result;
    if (!result || !result.success) {
      throw new AppError('No se pudo liquidar la solicitud de cobro.', 400);
    }

    return result;
  },

  /**
   * Consultar datos y estado de una solicitud de cobro por QR
   * Oculta PII sensible (cedula completa, telefono y payer_id) salvo para el titular, pagador o personal.
   */
  async getPaymentRequest(requestId: string, actor?: AuthenticatedActor) {
    if (!requestId) {
      throw new AppError('requestId es requerido.', 400);
    }

    const res = await query(
      `SELECT pr.id, pr.request_number, pr.profile_id, pr.amount_usd, pr.amount_ves, pr.bcv_rate, 
              pr.concept, pr.qr_code_data, pr.status, pr.payer_id, pr.paid_at, pr.expires_at, pr.created_at,
              p.full_name as recipient_name, p.cedula_type, p.cedula_number, p.phone as recipient_phone
       FROM public.ubii_payment_requests pr
       JOIN public.ubii_profiles p ON p.id = pr.profile_id
       WHERE pr.id::text = $1 OR pr.request_number = $1
       LIMIT 1`,
      [requestId]
    );

    if (res.rowCount === 0) {
      throw new AppError('Solicitud de cobro no encontrada.', 404);
    }

    const row = res.rows[0];
    const isStaff = actor && actor.role !== 'borrower';
    const isParticipant =
      actor && (actor.profileId === row.profile_id || (row.payer_id && actor.profileId === row.payer_id));

    if (isStaff || isParticipant) {
      return row;
    }

    let sanitizedQrData = row.qr_code_data;
    if (sanitizedQrData && typeof sanitizedQrData === 'object') {
      const { recipientCi: _omitCi, ...rest } = sanitizedQrData as Record<string, unknown>;
      sanitizedQrData = rest;
    }

    return {
      id: row.id,
      request_number: row.request_number,
      profile_id: row.profile_id,
      amount_usd: row.amount_usd,
      amount_ves: row.amount_ves,
      bcv_rate: row.bcv_rate,
      concept: row.concept,
      qr_code_data: sanitizedQrData,
      status: row.status,
      paid_at: row.paid_at,
      expires_at: row.expires_at,
      created_at: row.created_at,
      recipient_name: row.recipient_name,
    };
  },
};
