import { query, pool } from '../config/db.js';
import { emailService } from './emailService.js';
import { notificationService } from './notificationService.js';
import { frappeService } from './frappeService.js';
import { PendingPaymentItem, ApprovePaymentDto, RejectPaymentDto, ReportPaymentDto } from '../types/index.js';
import { AppError } from '../middlewares/errorHandler.js';

async function assertNotSelfPaymentReview(paymentId?: string, reviewerId?: string, actionLabel: string = 'revisar'): Promise<void> {
  if (!reviewerId || !paymentId) return;
  const ownerRes = await query(
    `SELECT p.auth_user_id
       FROM public.ubii_payments pay
       JOIN public.ubii_profiles p ON p.id = pay.profile_id
      WHERE pay.id = $1`,
    [paymentId]
  );
  if (ownerRes.rowCount && ownerRes.rows[0].auth_user_id === reviewerId) {
    throw new AppError(`Segregacion de funciones: un operador no puede ${actionLabel} pagos propios.`, 403);
  }
}

export const paymentService = {
  /**
   * Listar pagos pendientes de conciliar (Pago Móvil / Transferencias bancarias)
   * Cubre tanto 'pending_review' como 'pending_verification'
   */
  async getPendingPaymentsList(): Promise<PendingPaymentItem[]> {
    const sql = `
      SELECT 
        pay.id as payment_id,
        pay.loan_id,
        pay.profile_id,
        pay.amount,
        pay.payment_method,
        pay.bank_origin,
        pay.reference_number,
        pay.payment_date,
        pay.status,
        pay.created_at,
        p.full_name as user_full_name,
        p.cedula_type,
        p.cedula_number,
        p.phone as user_phone,
        p.email as user_email,
        l.loan_number,
        l.remaining_amount as loan_remaining_amount,
        l.frappe_loan_id,
        inst.id as installment_id,
        inst.installment_number,
        inst.total_installments,
        inst.due_date as installment_due_date
      FROM public.ubii_payments pay
      JOIN public.ubii_profiles p ON p.id = pay.profile_id
      JOIN public.ubii_loans l ON l.id = pay.loan_id
      LEFT JOIN LATERAL (
        SELECT id, installment_number, total_installments, due_date
        FROM public.ubii_installments i
        WHERE i.loan_id = pay.loan_id AND i.status != 'paid'
        ORDER BY i.installment_number ASC
        LIMIT 1
      ) inst ON true
      WHERE pay.status IN ('pending_review', 'pending_verification')
      ORDER BY pay.created_at ASC
    `;

    const result = await query(sql);
    return result.rows as PendingPaymentItem[];
  },

  /**
   * Registrar reporte de pago emitido por el cliente (Pago Móvil / Transferencia bancaria)
   * La cuota pasa a 'pending_review' sin impactar límites ni scoring hasta su conciliación
   */
  async reportPayment(params: ReportPaymentDto & { ipAddress?: string; userAgent?: string }): Promise<any> {
    const { loanId, installmentId, referenceNumber, bankOrigin = 'Banesco', amount, paymentMethod = 'pago_movil' } = params;

    if (!loanId || !installmentId || !referenceNumber) {
      throw new AppError('loanId, installmentId y referenceNumber son obligatorios para reportar un pago.', 400);
    }

    try {
      const res = await query(
        `SELECT public.report_ubii_payment($1, $2, $3, $4, $5, $6) as result`,
        [loanId, installmentId, referenceNumber, bankOrigin, amount || null, paymentMethod]
      );

      return res.rows[0]?.result;
    } catch (err: any) {
      throw new AppError(err.message || 'Error al procesar reporte de pago.', 400);
    }
  },

  /**
   * Aprobar pago móvil / transferencia bancaria amortizando la cuota correspondiente
   * Verificado por la Mesa de Control / Backoffice
   */
  async approvePayment(params: ApprovePaymentDto & { ipAddress?: string; userAgent?: string }): Promise<{
    rpcResult: any;
    paymentId: string;
    loanId: string;
    frappeLoanId?: string;
    installmentId: string;
    referenceNumber: string;
    bankOrigin: string;
    paymentAmount: number;
  }> {
    const { paymentId, loanId, installmentId, referenceNumber, bankOrigin, reviewerId } = params;

    if (!paymentId && (!loanId || !installmentId)) {
      throw new AppError('Debe proveer paymentId o (loanId e installmentId).', 400);
    }

    let targetPaymentId = paymentId;

    // Si no se proporcionó paymentId, buscar o crear registro en ubii_payments en pending_review dentro de una transaccion
    if (!targetPaymentId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const existingPay = await client.query(
          `SELECT id FROM public.ubii_payments 
           WHERE loan_id = $1 AND installment_id = $2 AND status IN ('pending_review', 'pending_verification')
           LIMIT 1
           FOR UPDATE`,
          [loanId, installmentId]
        );

        if (existingPay.rowCount && existingPay.rows[0]) {
          targetPaymentId = existingPay.rows[0].id;
        } else {
          const instRes = await client.query(
            `SELECT i.id, COALESCE(i.amount_due, i.amount) AS effective_due, i.status, l.profile_id, p.auth_user_id
               FROM public.ubii_installments i
               JOIN public.ubii_loans l ON l.id = i.loan_id
               JOIN public.ubii_profiles p ON p.id = l.profile_id
              WHERE i.id = $1 AND i.loan_id = $2
              FOR UPDATE`,
            [installmentId, loanId]
          );
          if (instRes.rowCount === 0) {
            throw new AppError('Cuota o prestamo no encontrado.', 404);
          }
          const instRow = instRes.rows[0];
          if (instRow.status === 'paid') {
            throw new AppError('La cuota ya se encuentra pagada.', 409);
          }
          if (reviewerId && instRow.auth_user_id === reviewerId) {
            throw new AppError('Segregacion de funciones: un operador no puede aprobar pagos propios.', 403);
          }

          const insertRes = await client.query(
            `INSERT INTO public.ubii_payments (
               loan_id, profile_id, installment_id, amount, payment_method, bank_origin, reference_number, status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending_review')
             RETURNING id`,
            [
              loanId,
              instRow.profile_id,
              installmentId,
              instRow.effective_due,
              'pago_movil',
              bankOrigin || 'Banesco',
              referenceNumber || `PM-ADMIN-${Date.now()}`,
            ]
          );
          targetPaymentId = insertRes.rows[0].id;
        }

        await client.query('COMMIT');
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    }

    await assertNotSelfPaymentReview(targetPaymentId, reviewerId, 'aprobar');

    // Ejecutar RPC atómica de aprobación de pago
    let rpcResult: any;
    try {
      const rpcRes = await query(
        `SELECT public.approve_ubii_payment($1, $2) as result`,
        [targetPaymentId, reviewerId || null]
      );
      rpcResult = rpcRes.rows[0]?.result;
    } catch (err: any) {
      const msg = err?.message || 'Error al aprobar el pago en base de datos.';
      const statusCode = /no encontrado/i.test(msg)
        ? 404
        : /previamente|pagada|pendiente/i.test(msg)
        ? 409
        : 400;
      throw new AppError(msg, statusCode);
    }

    const resolvedLoanId = rpcResult.loanId;
    const resolvedInstallmentId = rpcResult.installmentId;
    const refNum = rpcResult.referenceNumber;
    const bank = rpcResult.bankOrigin;
    const paymentAmount = Number(rpcResult.amountPaid);
    const frappeLoanId = rpcResult.frappeLoanId;

    // Obtener datos del perfil para notificaciones y recibos por correo
    const loanRes = await query(
      `SELECT l.profile_id, p.full_name, p.email, l.loan_number, l.frappe_loan_id
       FROM public.ubii_loans l
       JOIN public.ubii_profiles p ON p.id = l.profile_id
       WHERE l.id = $1`,
      [resolvedLoanId]
    );

    if (loanRes.rowCount && loanRes.rows[0]) {
      const u = loanRes.rows[0];
      const targetFrappeLoanId = frappeLoanId || u.frappe_loan_id;

      if (u.email) {
        try {
          await emailService.sendPaymentReceiptEmail(
            u.email,
            u.full_name,
            rpcResult.installmentNumber || 1,
            4,
            paymentAmount,
            refNum,
            rpcResult.newStreak || 1,
            rpcResult.newScore || 375,
            rpcResult.remainingAmount || 0
          );
        } catch (emailErr: any) {
          console.warn('Error enviando correo de recibo:', emailErr.message);
        }
      }

      // Sincronización automática con Frappe Lending Core pasando frappe_loan_id real vinculado
      if (targetFrappeLoanId) {
        try {
          await frappeService.syncRepayment({
            loanNumber: u.loan_number,
            frappeLoanId: targetFrappeLoanId,
            amount: paymentAmount,
            reference: refNum,
            paymentMethod: bank ? 'pago_movil' : 'transferencia',
          });
        } catch (frappeErr: any) {
          console.warn('Frappe repayment sync warning:', frappeErr.message);
        }
      } else {
        console.info(`Préstamo ${u.loan_number} sin frappe_loan_id. Omitiendo sincronización con Frappe Core.`);
      }
    }

    return {
      rpcResult,
      paymentId: targetPaymentId!,
      loanId: resolvedLoanId,
      frappeLoanId,
      installmentId: resolvedInstallmentId,
      referenceNumber: refNum,
      bankOrigin: bank,
      paymentAmount,
    };
  },

  /**
   * Rechazar pago con motivo documentado y alertar al usuario
   */
  async rejectPayment(params: RejectPaymentDto & { ipAddress?: string; userAgent?: string }): Promise<{
    paymentId: string;
    profileId: string;
    amount: number;
    referenceNumber: string;
    reason: string;
  }> {
    const { paymentId, reason, notes, reviewerId, ipAddress, userAgent } = params;
    const finalReason = reason || notes || 'Referencia no encontrada en estado de cuenta bancario';

    if (!paymentId) {
      throw new AppError('paymentId es requerido para rechazar un pago.', 400);
    }

    await assertNotSelfPaymentReview(paymentId, reviewerId, 'rechazar');

    let rpcResult: any;
    try {
      const rpcRes = await query(
        `SELECT public.reject_ubii_payment($1::uuid, $2::varchar, $3::uuid, $4::varchar, $5::text) AS result`,
        [paymentId, finalReason, reviewerId || null, ipAddress || null, userAgent || null]
      );
      rpcResult = rpcRes.rows[0]?.result;
    } catch (err: any) {
      const msg = err?.message || 'Error al rechazar pago.';
      const statusCode = /no encontrado/i.test(msg) ? 404 : /pendiente/i.test(msg) ? 409 : 400;
      throw new AppError(msg, statusCode);
    }

    const profile_id = rpcResult.profileId;
    const amount = Number(rpcResult.amount);
    const reference_number = rpcResult.referenceNumber;

    // Notificar al usuario vía inbox
    await notificationService.createNotification({
      profileId: profile_id,
      type: 'payment',
      category: 'payments',
      title: '⚠️ Pago Rechazado / No Conciliado',
      message: `El pago de $${Number(amount).toFixed(2)} USD con Ref "${reference_number}" fue rechazado: "${finalReason}".`,
    });

    return {
      paymentId,
      profileId: profile_id,
      amount: Number(amount),
      referenceNumber: reference_number,
      reason: finalReason,
    };
  },
};
