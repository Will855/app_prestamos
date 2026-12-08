import { Router, Request, Response } from 'express';
import { loanService } from '../services/loanService.js';
import { requireAuth, requireProfileId, requireStaff } from '../middlewares/auth.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler, AppError } from '../middlewares/errorHandler.js';
import { ApiResponse, CreateLoanDto } from '../types/index.js';
import { query } from '../config/db.js';
import { loanRequestLimiter } from '../middlewares/rateLimiter.js';

export const loanRouter = Router();

// Toda la superficie de prestamos exige sesion: el perfil destino se toma
// del actor autenticado, nunca del cuerpo de la peticion.
loanRouter.use(requireAuth);

/**
 * POST /api/loans/quote
 * Plan de pagos de un crédito: tasa, interés, total y calendario de cuotas.
 *
 * El simulador de la PWA NO calcula nada: pide el plan aquí y muestra lo
 * que devuelve. Antes la PWA aplicaba su propia fórmula
 * (`amount * rate * (weeks/4)`) mientras la base de datos aplicaba otra
 * (`amount * (1 + rate)`), así que el prestatario veía una cuota y le
 * cobraban otra. Ahora hay una sola fórmula, en
 * `public.calculate_ubii_loan_terms()`.
 *
 * No muta nada: no crea préstamo, no toca la línea de crédito.
 */
loanRouter.post(
  '/quote',
  validateBody(['amount', 'termWeeks'], (body) => {
    const amount = Number(body.amount);
    if (isNaN(amount) || amount <= 0) {
      return 'El monto debe ser un numero mayor a 0.';
    }
    const term = Number(body.termWeeks);
    if (isNaN(term) || term < 1 || term > 52) {
      return 'El plazo debe estar entre 1 y 52 semanas.';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const profileId = requireProfileId(req);
    const amount = Number(req.body.amount);
    const termWeeks = Number(req.body.termWeeks);

    const quoteRes = await query(
      `SELECT public.calculate_ubii_loan_terms($1, $2, $3) AS quote`,
      [profileId, amount, termWeeks]
    );

    const quote = quoteRes.rows[0]?.quote;
    if (!quote) {
      throw new AppError('No se pudo calcular el plan de pagos.', 500);
    }

    const response: ApiResponse = {
      success: true,
      data: quote,
    };

    res.json(response);
  })
);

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

    if (req.actor?.role === 'borrower') {
      const actorProfileId = requireProfileId(req);
      if (loan.profileId !== actorProfileId) {
        throw new AppError('No tiene permisos para consultar este préstamo.', 403);
      }
    }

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
  requireStaff,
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
