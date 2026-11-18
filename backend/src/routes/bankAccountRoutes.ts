import { Router, Request, Response } from 'express';
import { bankAccountService } from '../services/bankAccountService.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { ApiResponse } from '../types/index.js';

export const bankAccountRouter = Router();

/**
 * GET /api/bank-accounts/profile/:profileId
 * Get all registered bank accounts for a user
 */
bankAccountRouter.get(
  '/profile/:profileId',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const profileId = String(req.params.profileId);
    const accounts = await bankAccountService.getByProfile(profileId);
    const response: ApiResponse = {
      success: true,
      data: accounts,
      message: 'Cuentas bancarias obtenidas exitosamente',
    };
    res.json(response);
  })
);

/**
 * POST /api/bank-accounts
 * Register a new bank account or Pago Móvil destination
 */
bankAccountRouter.post(
  '/',
  validateBody(['profileId', 'bankCode', 'bankName', 'accountType', 'cedulaNumber', 'accountHolderName']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const newAccount = await bankAccountService.create(req.body);
    const response: ApiResponse = {
      success: true,
      data: newAccount,
      message: 'Cuenta bancaria registrada exitosamente para desembolsos',
    };
    res.status(201).json(response);
  })
);

/**
 * DELETE /api/bank-accounts/:id
 * Remove a registered bank account
 */
bankAccountRouter.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const { profileId } = req.query;

    if (!profileId || typeof profileId !== 'string') {
      res.status(400).json({ success: false, error: 'profileId es requerido en query' });
      return;
    }

    const deleted = await bankAccountService.delete(id, String(profileId));
    const response: ApiResponse = {
      success: deleted,
      message: deleted ? 'Cuenta eliminada exitosamente' : 'Cuenta no encontrada',
    };
    res.json(response);
  })
);
