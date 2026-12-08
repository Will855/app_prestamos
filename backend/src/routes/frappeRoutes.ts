import { Router, Request, Response } from 'express';
import { frappeService } from '../services/frappeService.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { ApiResponse } from '../types/index.js';
import { requirePermission } from '../middlewares/auth.js';
import { StaffPermission } from '../services/permissionService.js';
import { complianceLimiter } from '../middlewares/rateLimiter.js';

export const frappeRouter = Router();

frappeRouter.use(requirePermission(StaffPermission.FRAPPE_SYNC));
frappeRouter.use(complianceLimiter);

/**
 * GET /api/frappe/status
 * Check Frappe Core & Lending connection health
 */
frappeRouter.get(
  '/status',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const status = await frappeService.checkHealth();
    const response: ApiResponse = {
      success: status.connected,
      data: status,
      message: status.connected
        ? `Conectado exitosamente con Frappe Lending Core (${status.loggedUser})`
        : `Frappe Core no disponible: ${status.error}`,
    };
    res.json(response);
  })
);

/**
 * POST /api/frappe/sync-customer
 * Sync a customer to Frappe ERPNext
 */
frappeRouter.post(
  '/sync-customer',
  validateBody(['id', 'fullName', 'cedula', 'email', 'phone']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const result = await frappeService.syncCustomer(req.body);
    const response: ApiResponse = {
      success: result.success,
      data: result,
      message: result.synced
        ? `Cliente sincronizado en Frappe ERPNext (${result.customerName})`
        : `Fallo de sincronización: ${result.error}`,
    };
    res.json(response);
  })
);

/**
 * POST /api/frappe/sync-loan
 * Sync a loan disbursement to Frappe Lending
 */
frappeRouter.post(
  '/sync-loan',
  validateBody(['loanNumber', 'customerName', 'amount']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const result = await frappeService.syncLoan(req.body);
    const response: ApiResponse = {
      success: result.success,
      data: result,
      message: result.synced
        ? `Préstamo sincronizado en Frappe Lending (${result.loanId})`
        : `Fallo de sincronización: ${result.error}`,
    };
    res.json(response);
  })
);

/**
 * POST /api/frappe/sync-repayment
 * Sync a loan repayment to Frappe Lending
 */
frappeRouter.post(
  '/sync-repayment',
  validateBody(['loanNumber', 'amount', 'reference']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const result = await frappeService.syncRepayment(req.body);
    const response: ApiResponse = {
      success: result.success,
      data: result,
      message: result.synced
        ? `Pago de amortización registrado en Frappe Lending (${result.repaymentId})`
        : `Fallo de sincronización: ${result.error}`,
    };
    res.json(response);
  })
);
