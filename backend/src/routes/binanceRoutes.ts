import { Router, Request, Response } from 'express';
import { binanceService } from '../services/binanceService.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { requireAuth } from '../middlewares/auth.js';
import { CreateBinanceOrderDto, BinancePayoutDto, ApiResponse } from '../types/index.js';

export const binanceRouter = Router();

/**
 * Router PUBLICO del webhook de Binance Pay.
 *
 * Binance Pay notifica desde su propia infraestructura: no llega un access
 * token de Supabase en la peticion. La proteccion es criptografica (firma
 * HMAC-SHA512 sobre timestamp + nonce + cuerpo crudo, con ventana anti-replay),
 * por eso NO debe pasar por requireAuth.
 *
 * Se monta en /api/binance/webhook desde server.ts.
 */
export const binanceWebhookRouter = Router();

/**
 * POST /api/binance/create-order
 * Crear orden de cobro Binance Pay
 */
binanceRouter.post(
  '/create-order',
  validateBody<CreateBinanceOrderDto>(['amount'], (body) => {
    const amount = Number(body.amount);
    if (isNaN(amount) || amount <= 0) {
      return 'Monto debe ser un número mayor a 0.';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { amount, currency = 'USDT', orderId, description, profileId, loanId, installmentId } = req.body;

    const order = await binanceService.createOrder({
      amount: Number(amount),
      currency,
      orderId,
      description,
      profileId,
      loanId,
      installmentId,
    });

    const response: ApiResponse = {
      ...order,
      data: order,
    };

    res.json(response);
  })
);

/**
 * POST /api/binance/webhook
 * Webhook de Binance Pay con validación estricta de firma criptográfica HMAC-SHA512 y timestamp
 */
binanceWebhookRouter.post(
  '/',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const timestampHeader = req.header('Binancepay-Timestamp');
    const nonceHeader = req.header('Binancepay-Nonce');
    const signatureHeader = req.header('Binancepay-Signature');

    // Recuperar el cuerpo en crudo para la validación criptográfica exacta
    const rawBody = (req as any).rawBody || JSON.stringify(req.body);

    // Validación estricta de firma HMAC-SHA512
    const verifyResult = binanceService.verifyWebhookSignature(
      rawBody,
      timestampHeader,
      nonceHeader,
      signatureHeader
    );

    if (!verifyResult.valid) {
      console.warn('[Binance Pay Webhook] Rejected unauthorized payload:', verifyResult.reason);
      res.status(401).json({
        returnCode: 'FAIL',
        returnMessage: verifyResult.reason || 'Invalid signature or timestamp',
      });
      return;
    }

    // Procesar evento de pago
    const payload = req.body;
    console.log('[Binance Pay Webhook] Verified signature successfully. Event:', payload.bizStatus);

    if (payload.bizStatus === 'PAY_SUCCESS') {
      const processResult = await binanceService.processWebhookPayment(payload);
      res.json({
        returnCode: 'SUCCESS',
        returnMessage: null,
        data: processResult,
      });
      return;
    }

    res.json({
      returnCode: 'SUCCESS',
      returnMessage: 'Event acknowledged',
    });
  })
);

/**
 * GET /api/binance/order/:orderId
 * Consultar estado de una orden de Binance Pay
 */
binanceRouter.get(
  '/order/:orderId',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const orderId = String(req.params.orderId);
    const order = await binanceService.getOrderStatus(orderId);

    const response: ApiResponse = {
      success: true,
      data: order,
      ...order,
    };

    res.json(response);
  })
);

/**
 * POST /api/binance/payout
 * Endpoint de retiro/envío a Binance Pay (UID, Pay ID, Email)
 */
binanceRouter.post(
  '/payout',
  validateBody<BinancePayoutDto>(['profileId', 'recipientValue', 'amount'], (body) => {
    const amount = Number(body.amount);
    if (isNaN(amount) || amount <= 0) {
      return 'amount debe ser un número mayor a 0.';
    }
    const cleanVal = body.recipientValue ? body.recipientValue.trim() : '';
    if (body.recipientType === 'EMAIL') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanVal)) {
        return 'El correo de Binance es inválido.';
      }
    } else if (['UID', 'PAY_ID'].includes(body.recipientType || 'UID')) {
      if (!/^\d{8,12}$/.test(cleanVal)) {
        return 'El ID de Binance Pay debe contener entre 8 y 12 dígitos numéricos.';
      }
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { profileId, recipientType = 'UID', recipientValue, amount, note } = req.body;

    const payout = await binanceService.createPayout({
      profileId,
      recipientType,
      recipientValue,
      amount: Number(amount),
      note,
    });

    const response: ApiResponse = {
      ...payout,
      data: payout,
    };

    res.json(response);
  })
);
