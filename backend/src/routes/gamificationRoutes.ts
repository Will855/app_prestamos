import { Router, Request, Response } from 'express';
import { gamificationService } from '../services/gamificationService.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { requirePermission } from '../middlewares/auth.js';
import { StaffPermission } from '../services/permissionService.js';
import { complianceLimiter, publicLimiter } from '../middlewares/rateLimiter.js';

export const gamificationRouter = Router();

/**
 * GET /api/gamification/rules
 * Consultar reglas vigentes de gamificación (lectura pública para PWA y Staff)
 */
gamificationRouter.get(
  '/rules',
  publicLimiter,
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const rules = await gamificationService.getRules();
    res.json({ success: true, data: rules });
  })
);

/**
 * PUT /api/gamification/rules
 * Actualizar reglas de gamificación (exclusivo de personal con el permiso
 * `gamification.manage`: por defecto admin, supervisor y analyst).
 */
gamificationRouter.put(
  '/rules',
  requirePermission(StaffPermission.GAMIFICATION_MANAGE),
  complianceLimiter,
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const updatedBy = req.actor?.authUserId;
    const rules = await gamificationService.updateRules(req.body, updatedBy);
    res.json({
      success: true,
      message: 'Reglas de gamificación actualizadas correctamente.',
      data: rules,
    });
  })
);
