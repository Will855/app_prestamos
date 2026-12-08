import { Router, Request, Response } from 'express';
import { loanService } from '../services/loanService.js';
import { requireAuth, requireProfileId, requireStaffRole } from '../middlewares/auth.js';
import { validateBody, validateUuidParams, validateUuidBody } from '../middlewares/validateRequest.js';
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
    if (!Number.isInteger(term) || term < 1 || term > 52) {
      return 'El plazo debe ser un entero entre 1 y 52 semanas.';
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
  validateBody<CreateLoanDto>(['amount'], (body) => {
    const amount = Number(body.amount);
    if (isNaN(amount) || amount <= 0) {
      return 'El monto debe ser un numero mayor a 0.';
    }
    if (body.termWeeks !== undefined && body.termWeeks !== null) {
      const term = Number(body.termWeeks);
      if (!Number.isInteger(term) || term < 1 || term > 52) {
        return 'El plazo debe ser un entero entre 1 y 52 semanas.';
      }
    }
    return null;
  }),
  validateUuidBody(['bankAccountId']),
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
  validateUuidParams(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const requested = String(req.params.profileId);
    const actorProfileId = req.actor!.profileId;

    // Control de acceso y frontera de cartera (LOAN-05):
    // Prestatario: solo consulta su propio perfil.
    // Personal operativo: 'supervisor' y 'admin' pueden consultar cualquier perfil;
    // 'collector' y 'analyst' solo perfiles que tengan creditos asignados a su cartera.
    if (req.actor!.role === 'borrower') {
      if (requested !== actorProfileId) {
        res.status(403).json({
          success: false,
          error: 'No tiene permisos para consultar la cartera de otro usuario.',
        });
        return;
      }
    } else if (req.actor!.role === 'staff') {
      const staffRole = req.actor!.staffRole;
      if (!['supervisor', 'admin'].includes(staffRole || '')) {
        const scopeRes = await query(
          `SELECT 1 FROM public.ubii_loans WHERE profile_id = $1 AND staff_id = $2 LIMIT 1`,
          [requested, req.actor!.staffId]
        );
        if (scopeRes.rowCount === 0) {
          res.status(403).json({
            success: false,
            error: 'No tiene permisos para consultar la cartera de un prestatario fuera de su asignación.',
          });
          return;
        }
      }
    } else {
      res.status(403).json({ success: false, error: 'Rol no autorizado para consultar cartera.' });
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
  validateUuidParams(['id']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const loan = await loanService.getLoanById(id);

    if (req.actor!.role === 'borrower') {
      if (loan.profileId !== req.actor!.profileId) {
        res.status(403).json({
          success: false,
          error: 'No tiene permisos para consultar los detalles de este credito.',
        });
        return;
      }
    } else if (req.actor!.role === 'staff') {
      const staffRole = req.actor!.staffRole;
      if (!['supervisor', 'admin'].includes(staffRole || '')) {
        const loanStaffRes = await query(
          `SELECT 1 FROM public.ubii_loans WHERE id = $1 AND staff_id = $2 LIMIT 1`,
          [id, req.actor!.staffId]
        );
        if (loanStaffRes.rowCount === 0) {
          res.status(403).json({
            success: false,
            error: 'No tiene permisos para consultar un credito fuera de su cartera asignada.',
          });
          return;
        }
      }
    } else {
      res.status(403).json({ success: false, error: 'Rol no autorizado para consultar detalles de credito.' });
      return;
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
 * Forzar sincronización de un préstamo existente con Frappe Lending (solo personal operativo)
 */
loanRouter.post(
  '/:id/sync-frappe',
  requireStaffRole('analyst', 'supervisor', 'admin'),
  validateUuidParams(['id']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const staffRole = req.actor!.staffRole;

    if (staffRole === 'analyst') {
      const loanStaffRes = await query(
        `SELECT 1 FROM public.ubii_loans WHERE id = $1 AND staff_id = $2 LIMIT 1`,
        [id, req.actor!.staffId]
      );
      if (loanStaffRes.rowCount === 0) {
        res.status(403).json({
          success: false,
          error: 'No tiene permisos para sincronizar un crédito fuera de su cartera asignada.',
        });
        return;
      }
    }

    const result = await loanService.syncExistingLoan(id);

    const response: ApiResponse = {
      success: true,
      message: `Préstamo sincronizado con Frappe Lending (${result.frappeLoanId})`,
      data: result,
    };

    res.json(response);
  })
);
