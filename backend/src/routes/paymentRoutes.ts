import { Router, Request, Response } from 'express';
import { paymentService } from '../services/paymentService.js';
import { validateBody, validateUuidParams, validateUuidBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { ApiResponse, ReportPaymentDto } from '../types/index.js';
import { query } from '../config/db.js';
import { requireAuth, requireProfileId } from '../middlewares/auth.js';
import { paymentReportLimiter } from '../middlewares/rateLimiter.js';

export const paymentRouter = Router();

paymentRouter.use(requireAuth);

/**
 * GET /api/payments/destination
 * Datos bancarios oficiales de recaudacion Ubii configurados por entorno.
 * Si no estan configurados, responde data: null (el cliente nunca inventa cuentas).
 */
paymentRouter.get(
  '/destination',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const bankName = process.env.UBII_PAYMENT_BANK_NAME || '';
    const bankCode = process.env.UBII_PAYMENT_BANK_CODE || '';
    const phone = process.env.UBII_PAYMENT_PHONE || '';
    const accountNumber = process.env.UBII_PAYMENT_ACCOUNT || '';
    const rif = process.env.UBII_PAYMENT_RIF || '';
    const conceptPrefix = process.env.UBII_PAYMENT_CONCEPT_PREFIX || 'UBII';

    const hasDestination = Boolean(bankName && (phone || accountNumber) && rif);

    res.json({
      success: true,
      data: hasDestination
        ? {
            bankName,
            bankCode: bankCode || undefined,
            phone: phone || undefined,
            accountNumber: accountNumber || undefined,
            rif,
            conceptPrefix,
          }
        : null,
    });
  })
);

/**
 * POST /api/payments/report
 * Endpoint para que los clientes reporten pagos realizados (Pago Móvil / Transferencia)
 * La cuota pasa a 'pending_review' sin impactar límites ni scoring hasta la validación de Mesa de Control.
 */
paymentRouter.post(
  '/report',
  paymentReportLimiter,
  validateBody<ReportPaymentDto>(['loanId', 'installmentId', 'referenceNumber']),
  validateUuidBody(['loanId', 'installmentId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const ipAddress = (req.ip || req.socket.remoteAddress || '').slice(0, 45) || undefined;
    const userAgent = req.headers['user-agent'] || 'Ubii Lending Mobile PWA';

    // ------------------------------------------------------------------
    // Propiedad del credito (PAY-01, IDOR)
    //
    // La RPC `report_ubii_payment` valida la pertenencia con auth.uid(),
    // pero el backend la invoca por el pool `pg` como rol postgres, donde
    // auth.uid() es NULL y la comprobacion se salta. La validacion tiene
    // que hacerse AQUI, contra el actor autenticado.
    // ------------------------------------------------------------------
    const actorProfileId = requireProfileId(req);
    const loanId = String(req.body.loanId);

    const loanRes = await query(
      `SELECT l.id, l.profile_id, i.id AS installment_id, i.amount AS installment_amount, i.amount_due, i.status
         FROM public.ubii_loans l
         LEFT JOIN public.ubii_installments i ON i.loan_id = l.id AND i.id = $2
        WHERE l.id = $1`,
      [loanId, String(req.body.installmentId)]
    );

    if (loanRes.rowCount === 0) {
      res.status(404).json({
        success: false,
        error: 'El credito o la cuota indicada no existe.',
      });
      return;
    }

    const loan = loanRes.rows[0];

    if (loan.profile_id !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para reportar pagos de este credito.',
      });
      return;
    }

    if (!loan.installment_id) {
      res.status(404).json({
        success: false,
        error: 'La cuota indicada no pertenece a este credito.',
      });
      return;
    }

    // ------------------------------------------------------------------
    // Monto coherente con la cuota (PAY-03, sobrepago)
    //
    // Sin este control, el cliente puede reportar 10.000 USD por una cuota
    // de 10 USD: la mesa de control aprueba el comprobante y la cuota queda
    // pagada por un monto arbitrario.
    // ------------------------------------------------------------------
    const reportedAmount = req.body.amount;
    const installmentAmount = Number(loan.installment_amount);

    if (reportedAmount !== undefined && reportedAmount !== null) {
      const amount = Number(reportedAmount);

      if (isNaN(amount) || amount <= 0) {
        res.status(400).json({ success: false, error: 'El monto debe ser mayor a 0.' });
        return;
      }

      // Se admite el pago exacto o un pago parcial, nunca un sobrepago.
      const tolerance = 0.01;
      if (amount > installmentAmount + tolerance) {
        res.status(400).json({
          success: false,
          error: `El monto reportado ($${amount.toFixed(2)}) supera la cuota de $${installmentAmount.toFixed(2)}. Los pagos parciales si se admiten.`,
        });
        return;
      }
    }

    const result = await paymentService.reportPayment({
      ...req.body,
      ipAddress,
      userAgent,
    });

    const response: ApiResponse = {
      success: true,
      message: 'Comprobante de pago recibido. En proceso de verificación por la Mesa de Control.',
      data: result,
    };

    res.status(201).json(response);
  })
);

/**
 * GET /api/payments/loan/:loanId
 * Listar historial de pagos realizados y reportados para un préstamo
 */
paymentRouter.get(
  '/loan/:loanId',
  validateUuidParams(['loanId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const loanId = String(req.params.loanId);

    // Control de acceso y frontera de cartera (PAY-15):
    // Prestatario: solo consulta pagos de sus propios creditos.
    // Personal operativo: 'supervisor' y 'admin' pueden consultar cualquier credito;
    // 'collector' y 'analyst' solo creditos asignados a su cartera.
    if (req.actor!.role === 'borrower') {
      const ownerRes = await query(
        `SELECT 1 FROM public.ubii_loans l
           JOIN public.ubii_profiles p ON p.id = l.profile_id
          WHERE l.id = $1 AND p.auth_user_id = $2`,
        [loanId, req.actor!.authUserId]
      );
      if (ownerRes.rowCount === 0) {
        res.status(403).json({
          success: false,
          error: 'No tiene permisos para consultar los pagos de este credito.',
        });
        return;
      }
    } else if (req.actor!.role === 'staff') {
      const staffRole = req.actor!.staffRole;
      if (!['supervisor', 'admin'].includes(staffRole || '')) {
        const staffScope = await query(
          `SELECT 1 FROM public.ubii_loans WHERE id = $1 AND staff_id = $2 LIMIT 1`,
          [loanId, req.actor!.staffId]
        );
        if (staffScope.rowCount === 0) {
          res.status(403).json({
            success: false,
            error: 'No tiene permisos para consultar los pagos de un credito fuera de su cartera.',
          });
          return;
        }
      }
    } else {
      res.status(403).json({ success: false, error: 'Rol no autorizado.' });
      return;
    }

    const payRes = await query(
      `SELECT 
        pay.id,
        pay.loan_id,
        pay.installment_id,
        pay.amount,
        pay.payment_method,
        pay.bank_origin,
        pay.reference_number,
        pay.payment_date,
        pay.status,
        pay.created_at,
        inst.installment_number
       FROM public.ubii_payments pay
       LEFT JOIN public.ubii_installments inst ON inst.id = pay.installment_id
       WHERE pay.loan_id = $1
       ORDER BY pay.created_at DESC`,
      [loanId]
    );

    const response: ApiResponse = {
      success: true,
      count: payRes.rowCount || 0,
      data: payRes.rows,
    };

    res.json(response);
  })
);

/**
 * GET /api/payments/:id
 * Consultar estado de un pago específico
 */
paymentRouter.get(
  '/:id',
  validateUuidParams(['id']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);

    const payRes = await query(
      `SELECT 
        pay.*,
        l.profile_id AS loan_profile_id,
        l.staff_id AS loan_staff_id,
        l.loan_number,
        inst.installment_number
       FROM public.ubii_payments pay
       JOIN public.ubii_loans l ON l.id = pay.loan_id
       LEFT JOIN public.ubii_installments inst ON inst.id = pay.installment_id
       WHERE pay.id = $1`,
      [id]
    );

    if (payRes.rowCount === 0) {
      res.status(404).json({
        success: false,
        error: 'Pago no encontrado.',
      });
      return;
    }

    const payment = payRes.rows[0];

    // Control de acceso y frontera de cartera (PAY-15):
    // Prestatario: solo consulta sus propios pagos.
    // Personal operativo: 'supervisor' y 'admin' pueden consultar cualquier pago;
    // 'collector' y 'analyst' solo pagos de creditos asignados a su cartera.
    if (req.actor!.role === 'borrower') {
      if (payment.loan_profile_id !== req.actor!.profileId) {
        res.status(403).json({
          success: false,
          error: 'No tiene permisos para consultar este pago.',
        });
        return;
      }
    } else if (req.actor!.role === 'staff') {
      const staffRole = req.actor!.staffRole;
      if (!['supervisor', 'admin'].includes(staffRole || '')) {
        if (payment.loan_staff_id !== req.actor!.staffId) {
          res.status(403).json({
            success: false,
            error: 'No tiene permisos para consultar un pago fuera de su cartera asignada.',
          });
          return;
        }
      }
    } else {
      res.status(403).json({ success: false, error: 'Rol no autorizado.' });
      return;
    }

    delete payment.loan_profile_id;
    delete payment.loan_staff_id;

    const response: ApiResponse = {
      success: true,
      data: payment,
    };

    res.json(response);
  })
);
