import { Router, Request, Response } from 'express';
import { bcvService } from '../services/bcvService.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { ApiResponse, BcvRateResponse, IgtfCalculationResponse } from '../types/index.js';

export const bcvRouter = Router();

/**
 * GET /api/bcv/rate
 * Servicio de cotización oficial BCV (USD/VES) con caché en memoria y fallback dinámico
 */
bcvRouter.get(
  '/rate',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const rateData = await bcvService.getBcvRate();

    const response: ApiResponse<BcvRateResponse> = {
      success: true,
      data: rateData,
      ...rateData,
    };

    res.json(response);
  })
);

/**
 * POST /api/bcv/calculate-igtf
 * Cálculo transparente de IGTF (3%) para operaciones en divisas
 */
bcvRouter.post(
  '/calculate-igtf',
  validateBody(['amountUSD'], (body) => {
    if (body.amountUSD === undefined || body.amountUSD === null || isNaN(Number(body.amountUSD)) || Number(body.amountUSD) < 0) {
      return 'amountUSD debe ser un número válido >= 0.';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { amountUSD, paymentMethod = 'binance_usdt' } = req.body;
    const igtfData = await bcvService.calculateIgtf(Number(amountUSD), paymentMethod);

    const response: ApiResponse<IgtfCalculationResponse> = {
      success: true,
      data: igtfData,
      ...igtfData,
    };

    res.json(response);
  })
);
