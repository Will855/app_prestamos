import { Router, Request, Response } from 'express';
import { kycService } from '../services/kycService.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { requireStaff } from '../middlewares/auth.js';
import { ApiResponse, PendingKycItem, ApproveKycDto, RejectKycDto } from '../types/index.js';
import { complianceLimiter } from '../middlewares/rateLimiter.js';

export const adminKycRouter = Router();

// La mesa de control es exclusiva del personal autorizado.
adminKycRouter.use(requireStaff);

/**
 * GET /api/admin/kyc/pending
 * Listar verificaciones de identidad pendientes de revisión
 */
adminKycRouter.get(
  '/pending',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const list: PendingKycItem[] = await kycService.getPendingKycList();

    const response: ApiResponse<PendingKycItem[]> = {
      success: true,
      count: list.length,
      data: list,
    };

    res.json(response);
  })
);

/**
 * POST /api/admin/kyc/approve
 * Aprobar verificación KYC ejecutando auditoría, notificación por correo y activación de línea
 */
adminKycRouter.post(
  '/approve',
  complianceLimiter,
  validateBody<ApproveKycDto>(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { profileId, notes, riskScore } = req.body;

    // El revisor es SIEMPRE el personal autenticado. Aceptarlo del body
    // permitiria falsificar la bitacora de auditoria (atribuir la
    // aprobacion a un tercero).
    const reviewerId = req.actor!.authUserId;
    const ipAddress = (req.headers['x-forwarded-for'] as string) || req.ip || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || 'Ubii Admin Back-Office';

    const result = await kycService.approveKyc(
      profileId,
      notes,
      reviewerId,
      riskScore,
      ipAddress,
      userAgent
    );

    const response: ApiResponse = {
      success: true,
      message: 'Verificación KYC aprobada exitosamente y línea de crédito activada.',
      details: result.rpcResult,
      data: result.profile,
    };

    res.json(response);
  })
);

/**
 * POST /api/admin/kyc/reject
 * Rechazar verificación KYC con motivo documentado
 */
adminKycRouter.post(
  '/reject',
  complianceLimiter,
  validateBody<RejectKycDto>(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { profileId, reason } = req.body;

    // Mismo criterio: el revisor es el actor autenticado, no el body.
    const reviewerId = req.actor!.authUserId;
    const ipAddress = (req.headers['x-forwarded-for'] as string) || req.ip || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || 'Ubii Admin Back-Office';

    const result = await kycService.rejectKyc(
      profileId,
      reason,
      reviewerId,
      ipAddress,
      userAgent
    );

    const response: ApiResponse = {
      success: true,
      message: 'Verificación KYC rechazada con motivo documentado.',
      details: result.rpcResult,
      data: result.profile,
    };

    res.json(response);
  })
);
