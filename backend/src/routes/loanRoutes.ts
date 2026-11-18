import { Router, Request, Response } from 'express';
import { loanService } from '../services/loanService.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { ApiResponse, CreateLoanDto } from '../types/index.js';

export const loanRouter = Router();

/**
 * POST /api/loans/request
 * Solicitar un microcrédito y sincronizarlo de inmediato con Frappe Lending
 */
loanRouter.post(
  '/request',
  validateBody<CreateLoanDto>(['profileId', 'amount']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const result = await loanService.requestLoan(req.body);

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
    const profileId = String(req.params.profileId);
    const loans = await loanService.getLoansByProfile(profileId);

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
