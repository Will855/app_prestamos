import { Router, Request, Response } from 'express';
import { binanceService } from '../services/binanceService.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler, AppError } from '../middlewares/errorHandler.js';
import { requireAuth, requireProfileId } from '../middlewares/auth.js';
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
    const { amount, currency = 'USDT', orderId, description, loanId, installmentId } = req.body;

    // El profileId SIEMPRE es el del actor autenticado: el cliente no
    // puede abrir una orden de cobro a nombre de otra persona.
    const profileId = requireProfileId(req);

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
      success: true,
      data: order,
      ...order,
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

    // ------------------------------------------------------------------
    // A9: anti-replay de la nonce.
    //
    // La firma ya es valida: el payload no fue alterado. Lo que se impide
    // aqui es que un payload valido se procese DOS VECES. La nonce se
    // registra con clave primaria, asi que el segundo reenvio dentro de
    // la ventana de 5 minutos se rechaza.
    // ------------------------------------------------------------------
    const payload = req.body;
    let merchantTradeNo: string | null = null;
    try {
      const parsed = typeof payload?.data === 'string' ? JSON.parse(payload.data) : payload?.data;
      merchantTradeNo = parsed?.merchantTradeNo || null;
    } catch {
      merchantTradeNo = null;
    }

    const nonceIsNew = await binanceService.registerWebhookNonce(nonceHeader!, merchantTradeNo);
    if (!nonceIsNew) {
      console.warn('[Binance Pay Webhook] Rejected replayed nonce:', nonceHeader);
      res.status(401).json({
        returnCode: 'FAIL',
        returnMessage: 'Payload ya procesado (replay).',
      });
      return;
    }

    // Procesar evento de pago
    console.log('[Binance Pay Webhook] Verified signature successfully. Event:', payload.bizStatus);

    if (payload.bizStatus === 'PAY_SUCCESS') {
      try {
        const processResult = await binanceService.processWebhookPayment(payload);
        res.json({
          returnCode: 'SUCCESS',
          returnMessage: null,
          data: processResult,
        });
        return;
      } catch (err: any) {
        // Si falla por error transitorio (no por rechazo 4xx de negocio),
        // se libera la nonce para permitir reintentos legitimos de Binance.
        if (!(err instanceof AppError && err.statusCode < 500)) {
          await binanceService.releaseWebhookNonce(nonceHeader!).catch(() => undefined);
        }
        throw err;
      }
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

    // La orden pertenece al actor autenticado.
    const actorProfileId = requireProfileId(req);
    if (!order.profileId || order.profileId !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para consultar esta orden.',
      });
      return;
    }

    const response: ApiResponse = {
      success: true,
      data: order,
      ...order,
    };

    res.json(response);
  })
);

/**
 * GET /api/binance/status
 * Estado de la pasarela: si esta habilitada y por que no.
 *
 * La PWA lo consulta para ofrecer o esconder la opcion de pago con
 * Binance, en lugar de fallar en el ultimo momento.
 */
binanceRouter.get(
  '/status',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const configured = binanceService.isConfigured();

    const response: ApiResponse = {
      success: true,
      data: {
        enabled: configured,
        provider: 'binance_pay',
        supportedCurrencies: ['USDT', 'USDC'],
        reason: configured
          ? null
          : 'La pasarela Binance Pay no esta habilitada en esta instalacion. Use pago movil o transferencia bancaria.',
        // Los pagos en divisas llevan IGTF del 3%: el cliente debe saberlo
        // antes de elegir el metodo.
        igtfApplies: true,
      },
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
    const { recipientType = 'UID', recipientValue, amount, note } = req.body;

    // El perfil es el del actor: nadie retira desde la cartera de otro.
    const profileId = requireProfileId(req);

    // createPayout lanza AppError (501) mientras la integracion de payout
    // no este habilitada: no hay una respuesta de exito posible.
    const payout = await binanceService.createPayout({
      profileId,
      recipientType,
      recipientValue,
      amount: Number(amount),
      note,
    });

    const response: ApiResponse = {
      success: true,
      data: payout,
    };

    res.json(response);
  })
);
