import { Router, Request, Response } from 'express';
import { loanService } from '../services/loanService.js';
import { requireAuth, requireProfileId } from '../middlewares/auth.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { ApiResponse, CreateLoanDto } from '../types/index.js';
import { loanRequestLimiter } from '../middlewares/rateLimiter.js';

export const loanRouter = Router();

// Toda la superficie de prestamos exige sesion: el perfil destino se toma
// del actor autenticado, nunca del cuerpo de la peticion.
loanRouter.use(requireAuth);

/**
 * POST /api/loans/request
 * Solicitar un microcrédito y sincronizarlo de inmediato con Frappe Lending
 */
loanRouter.post(
  '/request',
  loanRequestLimiter,
  validateBody<CreateLoanDto>(['profileId', 'amount']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    // El profileId se deriva del token: se ignora el que venga en el body.
    const profileId = requireProfileId(req);
    const result = await loanService.requestLoan({ ...req.body, profileId });

    const response: ApiResponse = {
      success: true,
      message: result.frappeLoanId
        ? `Préstamo desembolsado y registrado en Frappe Lending (${result.frappeLoanId})`
        : 'Préstamo desembolsado exitosamente',
      data: result,
    };

    res.status(201).json(response);
  })
);

/**
 * GET /api/loans/profile/:profileId
 * Listar préstamos asociados a un cliente
 */
loanRouter.get(
  '/profile/:profileId',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const requested = String(req.params.profileId);
    const actorProfileId = req.actor!.profileId;

    // Un prestatario solo puede consultar su propia cartera.
    if (req.actor!.role === 'borrower' && requested !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para consultar la cartera de otro usuario.',
      });
      return;
    }

    const loans = await loanService.getLoansByProfile(requested);

    const response: ApiResponse = {
      success: true,
      count: loans.length,
      data: loans,
    };

    res.json(response);
  })
);

/**
 * GET /api/loans/:id
 * Consultar préstamo por ID con sus cuotas y frappe_loan_id
 */
loanRouter.get(
  '/:id',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const loan = await loanService.getLoanById(id);

    const response: ApiResponse = {
      success: true,
      data: loan,
    };

    res.json(response);
  })
);

/**
 * POST /api/loans/:id/sync-frappe
 * Forzar sincronización de un préstamo existente con Frappe Lending
 */
loanRouter.post(
  '/:id/sync-frappe',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const result = await loanService.syncExistingLoan(id);

    const response: ApiResponse = {
      success: true,
      message: `Préstamo sincronizado con Frappe Lending (${result.frappeLoanId})`,
      data: result,
    };

    res.json(response);
  })
);
