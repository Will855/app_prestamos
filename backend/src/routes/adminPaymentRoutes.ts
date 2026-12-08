import { Router, Request, Response } from 'express';
import { paymentService } from '../services/paymentService.js';
import { validateBody, validateUuidBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { requirePermission } from '../middlewares/auth.js';
import { StaffPermission } from '../services/permissionService.js';
import { ApiResponse, PendingPaymentItem, ApprovePaymentDto, RejectPaymentDto } from '../types/index.js';
import { complianceLimiter } from '../middlewares/rateLimiter.js';

export const adminPaymentRouter = Router();

// La conciliacion bancaria se abre por PERMISOS (`payments.*`), igual que
// la mesa KYC. El colector de cobranza no tiene ninguno de ellos.

/**
 * GET /api/admin/payments/pending
 * Listar pagos pendientes de conciliar (Pago Móvil / Transferencias)
 */
adminPaymentRouter.get(
  '/pending',
  requirePermission(StaffPermission.PAYMENTS_PENDING_READ),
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
  requirePermission(StaffPermission.PAYMENTS_APPROVE),
  validateBody<ApprovePaymentDto>([], (body) => {
    if (!body.paymentId && (!body.loanId || !body.installmentId)) {
      return 'Debe proveer paymentId o (loanId e installmentId).';
    }
    return null;
  }),
  validateUuidBody(['paymentId', 'loanId', 'installmentId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const ipAddress = (req.ip || req.socket.remoteAddress || '').slice(0, 45) || undefined;
    const userAgent = req.headers['user-agent'] || 'Ubii Admin Back-Office';

    const result = await paymentService.approvePayment({
      ...req.body,
      // El revisor es el personal autenticado: atribuir la conciliacion a
      // un id del body permitiria falsear la auditoria.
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
  requirePermission(StaffPermission.PAYMENTS_REJECT),
  validateBody<RejectPaymentDto>(['paymentId']),
  validateUuidBody(['paymentId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const ipAddress = (req.ip || req.socket.remoteAddress || '').slice(0, 45) || undefined;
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
