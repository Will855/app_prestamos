import { Router, Request, Response } from 'express';
import { requirePermission } from '../middlewares/auth.js';
import { StaffPermission } from '../services/permissionService.js';
import { complianceLimiter } from '../middlewares/rateLimiter.js';
import { asyncHandler, AppError } from '../middlewares/errorHandler.js';
import { getJobsStatus, hasRegisteredJob, runJobByName } from '../jobs/jobRunner.js';
import { ApiResponse } from '../types/index.js';

export const adminJobsRouter = Router();

adminJobsRouter.use(requirePermission(StaffPermission.JOBS_MANAGE));

/**
 * GET /api/admin/jobs/status
 * Estado y ultima ejecucion de los jobs programados del backend.
 */
adminJobsRouter.get(
  '/status',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const response: ApiResponse = {
      success: true,
      data: getJobsStatus(),
    };
    res.json(response);
  })
);

/**
 * POST /api/admin/jobs/:jobName/run
 * Ejecuta manualmente un job registrado respetando su advisory lock.
 */
adminJobsRouter.post(
  '/:jobName/run',
  complianceLimiter,
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const jobName = String(req.params.jobName || '').trim();
    if (!hasRegisteredJob(jobName)) {
      throw new AppError(`Job no registrado: ${jobName}`, 404);
    }

    const result = await runJobByName(jobName);
    const response: ApiResponse = {
      success: true,
      data: result,
    };
    res.json(response);
  })
);
