import { query } from '../config/db.js';
import { frappeService } from './frappeService.js';
import { emailService } from './emailService.js';
import { bcvService } from './bcvService.js';
import { CreateLoanDto, Loan } from '../types/index.js';
import { AppError } from '../middlewares/errorHandler.js';

export const loanService = {
  /**
   * Solicitar un nuevo micropréstamo, registrar cuotas y sincronizar
   * de inmediato con el Core Contable de Frappe Lending.
   */
  async requestLoan(params: CreateLoanDto): Promise<{
    loanId: string;
    loanNumber: string;
    frappeLoanId?: string | null;
    amount: number;
    termWeeks: number;
    installments: any[];
  }> {
    const { profileId, amount, termWeeks = 4, disbursementMethod = 'pago_movil', disbursementBank = '0102', disbursementPhone } = params;

    if (!profileId || !amount || amount <= 0) {
      throw new AppError('profileId y amount válido son requeridos para solicitar un crédito.', 400);
    }

    // 1. Obtener datos del solicitante
    const profileRes = await query(
      `SELECT id, full_name, cedula_type, cedula_number, email, phone, occupation, kyc_status
       FROM public.ubii_profiles WHERE id = $1`,
      [profileId]
    );

    if (profileRes.rowCount === 0) {
      throw new AppError('Perfil de usuario no encontrado.', 404);
    }

    const profile = profileRes.rows[0];

    // 1.1 Verificar que el usuario tenga una cuenta bancaria registrada para desembolso
    const bankRes = await query(
      `SELECT id, bank_code, bank_name, account_number, account_type, phone
       FROM public.ubii_bank_accounts
       WHERE profile_id = $1 ${params.bankAccountId ? 'AND id = $2' : ''}
       ORDER BY is_default DESC, created_at DESC
       LIMIT 1`,
      params.bankAccountId ? [profileId, params.bankAccountId] : [profileId]
    );

    if (bankRes.rowCount === 0) {
      throw new AppError(
        'Debes registrar una cuenta bancaria o destino de Pago Móvil a tu nombre antes de solicitar un crédito.',
        400
      );
    }

    const destinationBank = bankRes.rows[0];

    // 2. Ejecutar la función RPC atómica de solicitud de préstamo en PostgreSQL
    const rpcRes = await query(
      `SELECT public.request_ubii_loan($1, $2, $3, $4, $5, $6) as result`,
      [
        profileId,
        amount,
        termWeeks,
        destinationBank.id,
        destinationBank.account_type,
        destinationBank.bank_code,
      ]
    );

    const rpcResult = rpcRes.rows[0]?.result;
    if (!rpcResult || !rpcResult.loanId) {
      throw new AppError('Fallo al generar el préstamo en base de datos.', 500);
    }

    const loanId = rpcResult.loanId;
    const loanNumber = rpcResult.loanNumber;

    // 3. Obtener cuotas generadas
    const instRes = await query(
      `SELECT id, installment_number, total_installments, due_date, amount, status
       FROM public.ubii_installments
       WHERE loan_id = $1
       ORDER BY installment_number ASC`,
      [loanId]
    );

    // 4. Sincronizar cliente con Frappe ERPNext si aún no está
    try {
      await frappeService.syncCustomer({
        id: profile.id,
        fullName: profile.full_name,
        cedula: `${profile.cedula_type}-${profile.cedula_number}`,
        email: profile.email,
        phone: profile.phone,
        occupation: profile.occupation,
      });
    } catch (custErr: any) {
      console.warn('Advertencia al sincronizar cliente en Frappe:', custErr.message);
    }

    // 5. Sincronizar inmediatamente el préstamo en Frappe Lending Core
    let frappeLoanId: string | null = null;
    try {
      const frappeSync = await frappeService.syncLoan({
        loanNumber,
        profileId,
        customerName: `${profile.full_name} (${profile.cedula_type}-${profile.cedula_number})`,
        amount,
        termWeeks,
      });

      if (frappeSync.success && frappeSync.loanId) {
        frappeLoanId = frappeSync.loanId;

        // Guardar el frappe_loan_id en la tabla public.ubii_loans
        await query(
          `UPDATE public.ubii_loans 
           SET frappe_loan_id = $1, updated_at = NOW() 
           WHERE id = $2`,
          [frappeLoanId, loanId]
        );
      }
    } catch (frappeErr: any) {
      console.warn('Frappe loan sync warning (degradación graceful):', frappeErr.message);
    }

    // 6. Despachar recibo de desembolso por correo electrónico
    if (profile.email) {
      try {
        const rateInfo = await bcvService.getBcvRate().catch(() => ({ rate: 45.85 }));
        const bcvRate = rateInfo.rate || 45.85;
        const totalWithInterest = Number(rpcResult.totalAmount || amount);
        const weeklyInstallmentUSD = Number(
          rpcResult.weeklyInstallment || totalWithInterest / termWeeks
        );

        await emailService.sendLoanDisbursementEmail(
          profile.email,
          profile.full_name,
          loanNumber,
          amount,
          amount * bcvRate,
          bcvRate,
          termWeeks,
          weeklyInstallmentUSD
        );
      } catch (mailErr: any) {
        console.warn('Advertencia al enviar correo de desembolso:', mailErr.message);
      }
    }

    return {
      loanId,
      loanNumber,
      frappeLoanId,
      amount,
      termWeeks,
      installments: instRes.rows,
    };
  },

  /**
   * Obtener detalle de préstamo con sus cuotas y frappe_loan_id
   */
  async getLoanById(loanId: string): Promise<Loan> {
    const loanRes = await query(
      `SELECT l.*, p.full_name as customer_name
       FROM public.ubii_loans l
       JOIN public.ubii_profiles p ON p.id = l.profile_id
       WHERE l.id = $1`,
      [loanId]
    );

    if (loanRes.rowCount === 0) {
      throw new AppError('Préstamo no encontrado.', 404);
    }

    const row = loanRes.rows[0];

    const instRes = await query(
      `SELECT * FROM public.ubii_installments WHERE loan_id = $1 ORDER BY installment_number ASC`,
      [loanId]
    );

    return {
      id: row.id,
      profileId: row.profile_id,
      loanNumber: row.loan_number,
      frappeLoanId: row.frappe_loan_id,
      amount: Number(row.amount),
      totalAmount: Number(row.total_amount),
      remainingAmount: Number(row.remaining_amount),
      termWeeks: row.term_weeks,
      status: row.status,
      disbursementBank: row.disbursement_bank,
      disbursementPhone: row.disbursement_phone,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      // (B4) Las cuotas se mapean al contrato camelCase que consume el
      // frontend. Antes se devolvian las filas crudas de Postgres
      // (installment_number, total_installments, due_date...) y el PWA
      // leia inst.number / inst.totalInstallments / inst.dueDate, que
      // eran undefined y se renderizaban como "Cuota #undefined".
      installments: instRes.rows.map((r: any) => ({
        id: r.id,
        loanId: r.loan_id,
        // El frontend lee `number`; el backend tambien expone
        // installmentNumber para el contrato de la API.
        number: r.installment_number,
        installmentNumber: r.installment_number,
        totalInstallments: r.total_installments,
        dueDate: r.due_date,
        amount: Number(r.amount),
        amountPaid: Number(r.amount_paid),
        amountDue: r.amount_due !== undefined ? Number(r.amount_due) : undefined,
        status: r.status,
        paidAt: r.paid_at,
      })),
    };
  },

  /**
   * Obtener préstamos de un usuario
   */
  async getLoansByProfile(profileId: string): Promise<Loan[]> {
    const loanRes = await query(
      `SELECT * FROM public.ubii_loans WHERE profile_id = $1 ORDER BY created_at DESC`,
      [profileId]
    );

    return loanRes.rows.map((r) => ({
      id: r.id,
      profileId: r.profile_id,
      loanNumber: r.loan_number,
      frappeLoanId: r.frappe_loan_id,
      amount: Number(r.amount),
      totalAmount: Number(r.total_amount),
      remainingAmount: Number(r.remaining_amount),
      termWeeks: r.term_weeks,
      status: r.status,
      disbursementBank: r.disbursement_bank,
      disbursementPhone: r.disbursement_phone,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  },

  /**
   * Sincronizar un préstamo existente con Frappe Lending y registrar su frappe_loan_id
   */
  async syncExistingLoan(loanId: string): Promise<{ success: boolean; frappeLoanId: string }> {
    const loanRes = await query(
      `SELECT l.*, p.full_name, p.cedula_type, p.cedula_number, p.email, p.phone
       FROM public.ubii_loans l
       JOIN public.ubii_profiles p ON p.id = l.profile_id
       WHERE l.id = $1`,
      [loanId]
    );

    if (loanRes.rowCount === 0) {
      throw new AppError('Préstamo no encontrado para sincronizar.', 404);
    }

    const row = loanRes.rows[0];

    const syncRes = await frappeService.syncLoan({
      loanNumber: row.loan_number,
      profileId: row.profile_id,
      customerName: `${row.full_name} (${row.cedula_type}-${row.cedula_number})`,
      amount: Number(row.amount),
      termWeeks: row.term_weeks,
    });

    if (!syncRes.success || !syncRes.loanId) {
      throw new AppError(`Error al sincronizar con Frappe: ${syncRes.error}`, 502);
    }

    await query(
      `UPDATE public.ubii_loans SET frappe_loan_id = $1, updated_at = NOW() WHERE id = $2`,
      [syncRes.loanId, loanId]
    );

    return {
      success: true,
      frappeLoanId: syncRes.loanId,
    };
  },
};
