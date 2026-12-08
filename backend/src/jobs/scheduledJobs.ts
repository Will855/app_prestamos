import { pool, query } from '../config/db.js';
import { config } from '../config/env.js';
import { bcvService } from '../services/bcvService.js';
import { binanceService } from '../services/binanceService.js';
import { emailService } from '../services/emailService.js';
import { loanService } from '../services/loanService.js';
import { notificationService } from '../services/notificationService.js';
import { JobDefinition, registerJobs } from './jobRunner.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/**
 * 1. Transicion automatica de cuotas a due_soon / overdue y sincronizacion
 *    del estado de prestamos en mora (hora oficial America/Caracas).
 */
export async function runMarkOverdueJob(): Promise<Record<string, unknown>> {
  const client = await pool.connect();
  let newlyOverdueRows: Array<{
    id: string;
    loan_id: string;
    profile_id: string;
    loan_number: string;
    installment_number: number;
    amount_due: string;
    caracas_today: string;
  }> = [];
  let promotedDueSoon = 0;
  let loansMarkedOverdue = 0;
  let loansRestoredActive = 0;

  try {
    await client.query('BEGIN');

    const dueSoonRes = await client.query(
      `UPDATE public.ubii_installments
          SET status = 'due_soon'
        WHERE status = 'pending'
          AND due_date >= (NOW() AT TIME ZONE 'America/Caracas')::date
          AND due_date <= ((NOW() AT TIME ZONE 'America/Caracas')::date + INTERVAL '7 days')::date`
    );
    promotedDueSoon = dueSoonRes.rowCount || 0;

    const overdueRes = await client.query(
      `UPDATE public.ubii_installments i
          SET status = 'overdue'
         FROM public.ubii_loans l
        WHERE i.loan_id = l.id
          AND l.status IN ('active', 'overdue')
          AND i.status IN ('pending', 'due_soon')
          AND i.due_date < (NOW() AT TIME ZONE 'America/Caracas')::date
        RETURNING i.id, i.loan_id, l.profile_id, l.loan_number, i.installment_number,
                  COALESCE(i.amount_due, i.amount)::text AS amount_due,
                  ((NOW() AT TIME ZONE 'America/Caracas')::date)::text AS caracas_today`
    );
    newlyOverdueRows = overdueRes.rows;

    const loansOverRes = await client.query(
      `UPDATE public.ubii_loans l
          SET status = 'overdue',
              updated_at = NOW()
        WHERE l.status = 'active'
          AND EXISTS (
            SELECT 1 FROM public.ubii_installments i
             WHERE i.loan_id = l.id
               AND i.status <> 'paid'
               AND i.due_date < (NOW() AT TIME ZONE 'America/Caracas')::date
          )`
    );
    loansMarkedOverdue = loansOverRes.rowCount || 0;

    const loansRestoreRes = await client.query(
      `UPDATE public.ubii_loans l
          SET status = 'active',
              updated_at = NOW()
        WHERE l.status = 'overdue'
          AND EXISTS (
            SELECT 1 FROM public.ubii_installments i
             WHERE i.loan_id = l.id AND i.status <> 'paid'
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.ubii_installments i
             WHERE i.loan_id = l.id
               AND i.status <> 'paid'
               AND i.due_date < (NOW() AT TIME ZONE 'America/Caracas')::date
          )`
    );
    loansRestoredActive = loansRestoreRes.rowCount || 0;

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  let notificationsSent = 0;
  for (const row of newlyOverdueRows) {
    const reminderKey = `overdue:${row.id}:${row.caracas_today}`;
    const existsRes = await query(
      `SELECT 1 FROM public.ubii_notifications
        WHERE profile_id = $1 AND metadata->>'reminderKey' = $2
        LIMIT 1`,
      [row.profile_id, reminderKey]
    );
    if (existsRes.rowCount && existsRes.rowCount > 0) continue;

    await notificationService.createNotification({
      profileId: row.profile_id,
      type: 'payment',
      category: 'payments',
      title: `Cuota #${row.installment_number} en mora`,
      message: `Tu cuota #${row.installment_number} del credito ${row.loan_number} por $${Number(row.amount_due).toFixed(2)} USD ha vencido. Regularizala para proteger tu score.`,
      metadata: {
        reminderKey,
        loanId: row.loan_id,
        installmentId: row.id,
      },
    });
    notificationsSent += 1;
  }

  return {
    promotedDueSoon,
    newlyOverdueInstallments: newlyOverdueRows.length,
    loansMarkedOverdue,
    loansRestoredActive,
    notificationsSent,
  };
}

/**
 * 2. Recordatorios preventivos (48h antes y dia de vencimiento), deduplicados por cuota.
 */
export async function runDueRemindersJob(): Promise<Record<string, unknown>> {
  const candidatesRes = await query(
    `SELECT i.id AS installment_id, i.loan_id, i.installment_number, i.due_date::text AS due_date,
            COALESCE(i.amount_due, i.amount) AS amount_due,
            l.profile_id, l.loan_number,
            p.full_name, p.email,
            COALESCE(cl.payment_streak, 0) AS payment_streak
       FROM public.ubii_installments i
       JOIN public.ubii_loans l ON l.id = i.loan_id
       JOIN public.ubii_profiles p ON p.id = l.profile_id
       LEFT JOIN public.ubii_credit_lines cl ON cl.profile_id = p.id
      WHERE l.status = 'active'
        AND i.status IN ('pending', 'due_soon')
        AND i.due_date BETWEEN (NOW() AT TIME ZONE 'America/Caracas')::date
                           AND ((NOW() AT TIME ZONE 'America/Caracas')::date + INTERVAL '2 days')::date
        AND NOT EXISTS (
          SELECT 1 FROM public.ubii_notifications n
           WHERE n.profile_id = l.profile_id
             AND n.metadata->>'reminderKey' = ('due_48h:' || i.id::text)
        )
      ORDER BY i.due_date ASC
      LIMIT 100`
  );

  let notificationsCreated = 0;
  let emailsDispatched = 0;

  for (const row of candidatesRes.rows) {
    const reminderKey = `due_48h:${row.installment_id}`;
    const amountDue = Number(row.amount_due);

    await notificationService.createNotification({
      profileId: row.profile_id,
      type: 'payment',
      category: 'payments',
      title: `Recordatorio de cuota #${row.installment_number}`,
      message: `Tu cuota #${row.installment_number} del credito ${row.loan_number} por $${amountDue.toFixed(2)} USD vence el ${row.due_date}.`,
      metadata: {
        reminderKey,
        loanId: row.loan_id,
        installmentId: row.installment_id,
      },
    });
    notificationsCreated += 1;

    if (row.email) {
      const mailRes = await emailService.sendInstallmentDueAlertEmail(
        row.email,
        row.full_name,
        Number(row.installment_number),
        amountDue,
        row.due_date,
        Number(row.payment_streak || 0)
      );
      if (mailRes?.success) emailsDispatched += 1;
    }
  }

  return {
    candidates: candidatesRes.rowCount || 0,
    notificationsCreated,
    emailsDispatched,
  };
}

/**
 * 3. Recuperacion de ordenes Binance aun vigentes + expiracion de ordenes Binance y QR vencidos.
 */
export async function runExpirePendingOrdersAndQrJob(): Promise<Record<string, unknown>> {
  let binancePolled = 0;
  let binanceRecovered = 0;

  if (binanceService.isConfigured()) {
    const openOrders = await query(
      `SELECT merchant_trade_no
         FROM public.ubii_binance_orders
        WHERE status IN ('INITIAL', 'PENDING')
          AND expires_at >= NOW()
          AND created_at < NOW() - INTERVAL '2 minutes'
        ORDER BY created_at ASC
        LIMIT 20`
    );

    for (const row of openOrders.rows) {
      binancePolled += 1;
      try {
        const apiResponse = await binanceService.queryOrderStatus(row.merchant_trade_no);
        const st = String(apiResponse?.data?.status || '').toUpperCase();
        if (st && st !== 'INITIAL' && st !== 'PENDING') {
          const orderData = apiResponse?.data || {};
          const settled = await binanceService.reconcileOrderStatus(
            row.merchant_trade_no,
            st,
            {
              ...orderData,
              totalFee: orderData.totalFee ?? orderData.orderAmount,
            },
            apiResponse
          );
          if (!settled.idempotent && (st === 'PAID' || st === 'PAY_SUCCESS' || st === 'SUCCESS')) {
            binanceRecovered += 1;
          }
        }
      } catch (err: any) {
        console.warn(`[CronJob:expire] No se pudo consultar orden Binance ${row.merchant_trade_no}:`, err?.message);
      }
    }
  }

  const expBinanceRes = await query<{ count: number }>(
    `SELECT public.expire_ubii_binance_orders() AS count`
  );
  const expiredBinanceOrders = Number(expBinanceRes.rows[0]?.count || 0);

  const expQrRes = await query(
    `UPDATE public.ubii_payment_requests
        SET status = 'expired'
      WHERE status = 'pending'
        AND expires_at < NOW()`
  );
  const expiredQrRequests = expQrRes.rowCount || 0;

  return {
    binancePolled,
    binanceRecovered,
    expiredBinanceOrders,
    expiredQrRequests,
  };
}

/**
 * 4. Reintento asincrono de sincronizacion con Frappe Lending para creditos sin frappe_loan_id.
 */
export async function runRetryFrappeSyncJob(): Promise<Record<string, unknown>> {
  if (!config.frappe.apiKey || !config.frappe.apiSecret) {
    return { skipped: true, reason: 'Credenciales de Frappe no configuradas.' };
  }

  const pendingLoans = await query(
    `SELECT id
       FROM public.ubii_loans
      WHERE frappe_loan_id IS NULL
        AND status IN ('active', 'overdue')
        AND created_at > NOW() - INTERVAL '14 days'
      ORDER BY created_at ASC
      LIMIT 10`
  );

  let synced = 0;
  let failed = 0;

  for (const row of pendingLoans.rows) {
    try {
      const res = await loanService.syncExistingLoan(row.id);
      if (res?.frappeLoanId) {
        synced += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return {
    checked: pendingLoans.rowCount || 0,
    synced,
    failed,
  };
}

/**
 * 5. Refresco periodico de tasa BCV en memoria y en ubii_system_settings.
 */
export async function runRefreshBcvRateJob(): Promise<Record<string, unknown>> {
  const rate = await bcvService.getBcvRate(true);
  return {
    rate: rate.rate,
    source: rate.source,
    fromCache: rate.fromCache,
  };
}

/**
 * 6. Limpieza de artefactos de seguridad expirados (nonces Binance y OTPs viejos).
 */
export async function runCleanupSecurityArtifactsJob(): Promise<Record<string, unknown>> {
  const nonceRes = await query<{ count: number }>(
    `SELECT public.cleanup_ubii_binance_nonces() AS count`
  );
  const deletedNonces = Number(nonceRes.rows[0]?.count || 0);

  const otpRes = await query(
    `DELETE FROM public.ubii_otp_verifications
      WHERE expires_at < NOW() - INTERVAL '1 day'
         OR (consumed_at IS NOT NULL AND consumed_at < NOW() - INTERVAL '7 days')`
  );
  const deletedOtps = otpRes.rowCount || 0;

  return {
    deletedNonces,
    deletedOtps,
  };
}

export const UBII_SCHEDULED_JOBS: JobDefinition[] = [
  {
    name: 'mark-overdue',
    description: 'Marca cuotas/prestamos vencidos en mora y actualiza due_soon',
    intervalMs: 15 * MINUTE,
    initialDelayMs: 10 * 1000,
    lockKey: 400101,
    handler: runMarkOverdueJob,
  },
  {
    name: 'due-reminders',
    description: 'Envia recordatorios preventivos por correo e inbox 48h antes del vencimiento',
    intervalMs: 60 * MINUTE,
    initialDelayMs: 25 * 1000,
    lockKey: 400102,
    handler: runDueRemindersJob,
  },
  {
    name: 'expire-orders-qr',
    description: 'Consulta ordenes Binance abiertas y expira ordenes Binance y QR vencidos',
    intervalMs: 5 * MINUTE,
    initialDelayMs: 15 * 1000,
    lockKey: 400103,
    handler: runExpirePendingOrdersAndQrJob,
  },
  {
    name: 'retry-frappe-sync',
    description: 'Reintenta sincronizar con Frappe Lending los prestamos sin frappe_loan_id',
    intervalMs: 10 * MINUTE,
    initialDelayMs: 45 * 1000,
    lockKey: 400104,
    handler: runRetryFrappeSyncJob,
  },
  {
    name: 'refresh-bcv-rate',
    description: 'Actualiza cotizacion oficial BCV en cache y ubii_system_settings',
    intervalMs: Math.max(5 * MINUTE, (config.bcv.cacheTtlSeconds || 3600) * 1000),
    initialDelayMs: 5 * 1000,
    lockKey: 400105,
    handler: runRefreshBcvRateJob,
  },
  {
    name: 'cleanup-security-artifacts',
    description: 'Limpia nonces de Binance y registros OTP expirados o consumidos',
    intervalMs: 6 * HOUR,
    initialDelayMs: 60 * 1000,
    lockKey: 400106,
    handler: runCleanupSecurityArtifactsJob,
  },
];

registerJobs(UBII_SCHEDULED_JOBS);
