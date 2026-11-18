import { Router, Request, Response } from 'express';
import { paymentService } from '../services/paymentService.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { ApiResponse, ReportPaymentDto } from '../types/index.js';
import { query } from '../config/db.js';
import { requireAuth } from '../middlewares/auth.js';

export const paymentRouter = Router();

paymentRouter.use(requireAuth);

/**
 * POST /api/payments/report
 * Endpoint para que los clientes reporten pagos realizados (Pago Móvil / Transferencia)
 * La cuota pasa a 'pending_review' sin impactar límites ni scoring hasta la validación de Mesa de Control.
 */
paymentRouter.post(
  '/report',
  validateBody<ReportPaymentDto>(['loanId', 'installmentId', 'referenceNumber']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const ipAddress = (req.headers['x-forwarded-for'] as string) || req.ip || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || 'Ubii Lending Mobile PWA';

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
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const loanId = String(req.params.loanId);

    // Un prestatario solo puede consultar los pagos de sus propios creditos.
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
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);

    const payRes = await query(
      `SELECT 
        pay.*,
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

    const response: ApiResponse = {
      success: true,
      data: payRes.rows[0],
    };

    res.json(response);
  })
);
