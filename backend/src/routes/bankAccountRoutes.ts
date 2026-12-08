import { Router, Request, Response } from 'express';
import { bankAccountService } from '../services/bankAccountService.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { validateBody, validateUuidParams, validateUuidBody } from '../middlewares/validateRequest.js';
import { requireAuth, requireProfileId } from '../middlewares/auth.js';
import { ApiResponse } from '../types/index.js';

export const bankAccountRouter = Router();

bankAccountRouter.use(requireAuth);

/**
 * GET /api/bank-accounts/profile/:profileId
 * Get all registered bank accounts for a user
 */
bankAccountRouter.get(
  '/profile/:profileId',
  validateUuidParams(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const requested = String(req.params.profileId);

    // ------------------------------------------------------------------
    // Propiedad del perfil (PAY-08, IDOR).
    //
    // Las cuentas bancarias son datos de la cuenta corriente del titular.
    // Sin esta comprobacion, cualquier autenticado podia leer los numeros
    // de cuenta de los demas.
    // ------------------------------------------------------------------
    const actorProfileId = requireProfileId(req);
    if (requested !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para consultar las cuentas de otro usuario.',
      });
      return;
    }

    const accounts = await bankAccountService.getByProfile(requested);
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
  validateUuidBody(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    // La cuenta se registra a nombre del actor: no se puede abrir una cuenta
    // de desembolso en el perfil de otra persona.
    const actorProfileId = requireProfileId(req);
    if (String(req.body.profileId) !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para registrar cuentas en otro perfil.',
      });
      return;
    }

    const newAccount = await bankAccountService.create({ ...req.body, profileId: actorProfileId });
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
  validateUuidParams(['id']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const { profileId } = req.query;

    if (!profileId || typeof profileId !== 'string') {
      res.status(400).json({ success: false, error: 'profileId es requerido en query' });
      return;
    }

    const actorProfileId = requireProfileId(req);
    if (String(profileId) !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para modificar cuentas de otro usuario.',
      });
      return;
    }

    try {
      const deleted = await bankAccountService.delete(id, actorProfileId);
      if (!deleted) {
        res.status(404).json({ success: false, error: 'Cuenta bancaria no encontrada o no pertenece al usuario.' });
        return;
      }
      const response: ApiResponse = {
        success: true,
        message: 'Cuenta bancaria eliminada exitosamente',
      };
      res.json(response);
    } catch (err: any) {
      if (err.message && err.message.includes('crédito activo')) {
        res.status(409).json({ success: false, error: err.message });
        return;
      }
      throw err;
    }
  })
);
