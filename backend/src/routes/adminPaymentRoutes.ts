import { Router, Request, Response } from 'express';
import { paymentService } from '../services/paymentService.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { requireStaff } from '../middlewares/auth.js';
import { ApiResponse, PendingPaymentItem, ApprovePaymentDto, RejectPaymentDto } from '../types/index.js';
import { complianceLimiter } from '../middlewares/rateLimiter.js';

export const adminPaymentRouter = Router();

// La conciliacion bancaria es exclusiva del personal autorizado.
adminPaymentRouter.use(requireStaff);

/**
 * GET /api/admin/payments/pending
 * Listar pagos pendientes de conciliar (Pago Móvil / Transferencias)
 */
adminPaymentRouter.get(
  '/pending',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const list: PendingPaymentItem[] = await paymentService.getPendingPaymentsList();

    const response: ApiResponse<PendingPaymentItem[]> = {
      success: true,
      count: list.length,
      data: list,
    };

    res.json(response);
  })
);

/**
 * POST /api/admin/payments/approve
 * Aprobar pago móvil / transferencia bancaria
 */
adminPaymentRouter.post(
  '/approve',
  complianceLimiter,
  validateBody<ApprovePaymentDto>([], (body) => {
    if (!body.paymentId && (!body.loanId || !body.installmentId)) {
      return 'Debe proveer paymentId o (loanId e installmentId).';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const ipAddress = (req.headers['x-forwarded-for'] as string) || req.ip || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || 'Ubii Admin Back-Office';

    const result = await paymentService.approvePayment({
      ...req.body,
      // El revisor es el personal autenticado: atribuir la conciliacion a
      // un id所做的 del body permitiria falsear la auditoria.
      reviewerId: req.actor!.authUserId,
      ipAddress,
      userAgent,
    });

    const response: ApiResponse = {
      success: true,
      message: 'Pago conciliado y aprobado con éxito.',
      details: result.rpcResult,
      data: result,
    };

    res.json(response);
  })
);

/**
 * POST /api/admin/payments/reject
 * Rechazar pago con motivo documentado
 */
adminPaymentRouter.post(
  '/reject',
  complianceLimiter,
  validateBody<RejectPaymentDto>(['paymentId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const ipAddress = (req.headers['x-forwarded-for'] as string) || req.ip || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || 'Ubii Admin Back-Office';

    const result = await paymentService.rejectPayment({
      ...req.body,
      reviewerId: req.actor!.authUserId,
      ipAddress,
      userAgent,
    });

    const response: ApiResponse = {
      success: true,
      message: 'Pago rechazado y notificado al usuario.',
      data: result,
    };

    res.json(response);
  })
);
