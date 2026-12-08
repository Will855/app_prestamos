import { Router, Request, Response } from 'express';
import { kycService } from '../services/kycService.js';
import { validateBody, validateUuidBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { requirePermission } from '../middlewares/auth.js';
import { StaffPermission } from '../services/permissionService.js';
import { ApiResponse, PendingKycItem, ApproveKycDto, RejectKycDto } from '../types/index.js';
import { complianceLimiter } from '../middlewares/rateLimiter.js';

export const adminKycRouter = Router();

// La mesa de control KYC se abre por PERMISOS, no por lista de roles:
// un oficial de KYC (kyc_officer) entra solo si tiene `kyc.pending.read`, y
// cada boton (aprobar / rechazar) se filtra por su propio permiso. Asi un
// admin puede revoke `kyc.approve` a una persona concreta sin cambiarle el
// rol, y el colector de cobranza sigue sin ver nada de esto.

/**
 * GET /api/admin/kyc/pending
 * Listar verificaciones de identidad pendientes de revisión
 */
adminKycRouter.get(
  '/pending',
  requirePermission(StaffPermission.KYC_PENDING_READ),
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
  requirePermission(StaffPermission.KYC_APPROVE),
  validateBody<ApproveKycDto>(['profileId']),
  validateUuidBody(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { profileId, notes, riskScore } = req.body;

    // El revisor es SIEMPRE el personal autenticado. Aceptarlo del body
    // permitiria falsificar la bitacora de auditoria (atribuir la
    // aprobacion a un tercero).
    const reviewerId = req.actor!.authUserId;
    const ipAddress = (req.ip || req.socket.remoteAddress || '').slice(0, 45) || undefined;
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
  requirePermission(StaffPermission.KYC_REJECT),
  validateBody<RejectKycDto>(['profileId']),
  validateUuidBody(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { profileId, reason } = req.body;

    // Mismo criterio: el revisor es el actor autenticado, no el body.
    const reviewerId = req.actor!.authUserId;
    const ipAddress = (req.ip || req.socket.remoteAddress || '').slice(0, 45) || undefined;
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
