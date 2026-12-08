import { Router, Request, Response } from 'express';
import { p2pService } from '../services/p2pService.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { requireAuth, requireProfileId } from '../middlewares/auth.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { ApiResponse, P2PLookupDto, P2PTransferDto, RecipientProfile, P2PTransferResult } from '../types/index.js';
import { transferLimiter } from '../middlewares/rateLimiter.js';

export const p2pRouter = Router();

p2pRouter.use(requireAuth);

/**
 * POST /api/p2p/lookup-recipient
 * Búsqueda en tiempo real del beneficiario por Cédula (V/E), Teléfono o Correo
 */
p2pRouter.post(
  '/lookup-recipient',
  validateBody<P2PLookupDto>(['identifier']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { identifier } = req.body;
    const recipient: RecipientProfile = await p2pService.lookupRecipient(identifier);

    const response: ApiResponse<RecipientProfile> = {
      success: true,
      found: true,
      recipient,
      data: recipient,
    };

    res.json(response);
  })
);

/**
 * POST /api/p2p/transfer
 * Ejecución atómica ACID de transferencia P2P con desglose bimonetario USD / Bs. (tasa BCV)
 * e idempotencia mediante idempotencyKey o header Idempotency-Key
 */
p2pRouter.post(
  '/transfer',
  transferLimiter,
  validateBody<P2PTransferDto>(
    ['senderProfileId', 'amountUSD'],
    (body) => {
      const amount = Number(body.amountUSD);
      if (isNaN(amount) || amount <= 0) {
        return 'amountUSD debe ser un número mayor a 0.';
      }
      const recipient = body.recipientProfileId || body.recipientIdentifier;
      if (!recipient) {
        return 'recipientProfileId o recipientIdentifier es obligatorio.';
      }
      if (body.senderProfileId === recipient) {
        return 'No puedes realizar una transferencia a ti mismo.';
      }
      return null;
    }
  ),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { senderProfileId, recipientProfileId, recipientIdentifier, amountUSD, note } = req.body;

    // ------------------------------------------------------------------
    // El emisor es SIEMPRE el actor autenticado (PAY-06).
    //
    // Aceptar el emisor del body permitiria mover saldo desde la linea de
    // credito de otra persona: el atacante no necesita saldo propio, solo
    // conocer el UUID del perfil de la victima.
    // ------------------------------------------------------------------
    const actorProfileId = requireProfileId(req);

    if (senderProfileId && senderProfileId !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para transferir desde el perfil de otro usuario.',
      });
      return;
    }

    const idempotencyKey =
      req.body.idempotencyKey ||
      (req.headers['idempotency-key'] as string) ||
      (req.headers['x-idempotency-key'] as string);

    const targetRecipient = recipientProfileId || recipientIdentifier;

    const result: P2PTransferResult = await p2pService.transferFunds(
      actorProfileId,
      targetRecipient,
      Number(amountUSD),
      note,
      idempotencyKey
    );

    const response: ApiResponse<P2PTransferResult> = {
      success: true,
      data: result,
      ...result,
    };

    res.json(response);
  })
);

/**
 * POST /api/p2p/qr/create
 * Generar solicitud de cobro por QR dinámico
 */
p2pRouter.post(
  '/qr/create',
  validateBody(['amountUSD'], (body) => {
    const amount = Number(body.amountUSD);
    if (!Number.isFinite(amount) || amount <= 0) {
      return 'amountUSD debe ser un número finito mayor a 0.';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const actorProfileId = requireProfileId(req);
    const { amountUSD, concept, expiresInMinutes } = req.body;

    const result = await p2pService.createPaymentRequest(
      actorProfileId,
      Number(amountUSD),
      concept,
      expiresInMinutes
    );

    const response: ApiResponse = {
      success: true,
      data: result,
      ...result,
    };

    res.json(response);
  })
);

/**
 * POST /api/p2p/qr/fulfill
 * Liquidar atómicamente una solicitud de cobro QR con bloqueo FOR UPDATE
 */
p2pRouter.post(
  '/qr/fulfill',
  validateBody(['requestId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const payerProfileId = requireProfileId(req);
    const { requestId } = req.body;

    const result = await p2pService.fulfillPaymentRequest(requestId, payerProfileId);

    const response: ApiResponse = {
      success: true,
      data: result,
      ...result,
    };

    res.json(response);
  })
);

/**
 * GET /api/p2p/qr/:requestId
 * Consultar datos de solicitud de cobro QR
 */
p2pRouter.get(
  '/qr/:requestId',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const requestId = String(req.params.requestId);
    const result = await p2pService.getPaymentRequest(requestId);

    const response: ApiResponse = {
      success: true,
      data: result,
    };

    res.json(response);
  })
);
