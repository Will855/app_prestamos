import { Router, Request, Response } from 'express';
import { p2pService } from '../services/p2pService.js';
import { validateBody, validateUuidBody } from '../middlewares/validateRequest.js';
import { requireAuth, requireProfileId } from '../middlewares/auth.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { ApiResponse, P2PLookupDto, P2PTransferDto, RecipientProfile, P2PTransferResult } from '../types/index.js';
import { transferLimiter, lookupLimiter } from '../middlewares/rateLimiter.js';

export const p2pRouter = Router();

p2pRouter.use(requireAuth);

/**
 * POST /api/p2p/lookup-recipient
 * Búsqueda en tiempo real del beneficiario por Cédula (V/E), Teléfono o Correo
 */
p2pRouter.post(
  '/lookup-recipient',
  lookupLimiter,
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
    ['amountUSD'],
    (body) => {
      const amount = Number(body.amountUSD);
      if (isNaN(amount) || amount <= 0) {
        return 'amountUSD debe ser un número mayor a 0.';
      }
      const recipient = body.recipientProfileId || body.recipientIdentifier;
      if (!recipient) {
        return 'recipientProfileId o recipientIdentifier es obligatorio.';
      }
      if (body.senderProfileId && body.senderProfileId === recipient) {
        return 'No puedes realizar una transferencia a ti mismo.';
      }
      return null;
    }
  ),
  validateUuidBody(['senderProfileId', 'recipientProfileId']),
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
 * Generar solicitud de cobro por QR dinámico (siempre vinculada al actor autenticado)
 */
p2pRouter.post(
  '/qr/create',
  transferLimiter,
  validateBody<Record<string, any>>(['amountUSD'], (body) => {
    const amount = Number(body.amountUSD);
    if (!Number.isFinite(amount) || amount <= 0) {
      return 'amountUSD debe ser un número mayor a 0.';
    }
    if (body.expiresInMinutes !== undefined && body.expiresInMinutes !== null) {
      const mins = Number(body.expiresInMinutes);
      if (!Number.isInteger(mins) || mins < 1 || mins > 43200) {
        return 'expiresInMinutes debe ser un entero entre 1 y 43200 minutos (30 dias).';
      }
    }
    if (body.concept !== undefined && body.concept !== null) {
      if (typeof body.concept !== 'string' || body.concept.length > 160) {
        return 'El concepto debe ser texto de maximo 160 caracteres.';
      }
    }
    return null;
  }),
  validateUuidBody(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const actorProfileId = requireProfileId(req);
    const { profileId, amountUSD, concept, expiresInMinutes } = req.body;

    if (profileId && profileId !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para crear solicitudes de cobro a nombre de otro usuario.',
      });
      return;
    }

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
 * Liquidar atómicamente una solicitud de cobro QR usando exclusivamente el perfil del pagador autenticado
 */
p2pRouter.post(
  '/qr/fulfill',
  transferLimiter,
  validateBody(['requestId']),
  validateUuidBody(['requestId', 'payerProfileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const actorProfileId = requireProfileId(req);
    const { requestId, payerProfileId } = req.body;

    if (payerProfileId && payerProfileId !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para liquidar un cobro QR desde el perfil de otro usuario.',
      });
      return;
    }

    const result = await p2pService.fulfillPaymentRequest(requestId, actorProfileId);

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
    const requestId = String(req.params.requestId).trim();
    if (!requestId || requestId.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(requestId)) {
      res.status(400).json({ success: false, error: 'Identificador de solicitud de cobro inválido.' });
      return;
    }
    const result = await p2pService.getPaymentRequest(requestId, req.actor);

    const response: ApiResponse = {
      success: true,
      data: result,
    };

    res.json(response);
  })
);
