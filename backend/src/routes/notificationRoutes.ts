import { Router, Request, Response } from 'express';
import { notificationService } from '../services/notificationService.js';
import { validateBody, validateParams, validateUuidParams, validateUuidBody } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { requireAuth, requireProfileId } from '../middlewares/auth.js';
import { complianceLimiter } from '../middlewares/rateLimiter.js';
import { ApiResponse, NotificationDto } from '../types/index.js';

export const notificationRouter = Router();

notificationRouter.use(requireAuth);

/**
 * GET /api/notifications/:profileId
 * Listar notificaciones del usuario con badge de no leídas y filtro por categoría
 */
notificationRouter.get(
  '/:profileId',
  validateParams(['profileId']),
  validateUuidParams(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const requested = String(req.params.profileId);
    const category = req.query.category ? String(req.query.category) : undefined;

    // ------------------------------------------------------------------
    // Propiedad del perfil (B2).
    //
    // Las notificaciones contienen datos privados del usuario (estados de
    // pago, KYC, avisos de seguridad). Sin esta comprobacion, cualquier
    // autenticado puede leer el bandeja de otro con solo conocer su UUID.
    // ------------------------------------------------------------------
    const actorProfileId = requireProfileId(req);
    if (requested !== actorProfileId) {
      res.status(403).json({
        success: false,
        error: 'No tiene permisos para consultar las notificaciones de otro usuario.',
      });
      return;
    }

    const result = await notificationService.getNotifications(actorProfileId, category);

    const response: ApiResponse = {
      success: true,
      data: result.notifications,
      unreadCount: result.unreadCount,
      count: result.notifications.length,
    };

    res.json(response);
  })
);

/**
 * POST /api/notifications/send
 * Enviar notificación al inbox del usuario
 */
notificationRouter.post(
  '/send',
  complianceLimiter,
  validateBody<NotificationDto>(['profileId', 'title', 'message'], (body) => {
    if (typeof body.title !== 'string' || body.title.trim().length === 0 || body.title.length > 200) {
      return 'El titulo debe tener entre 1 y 200 caracteres.';
    }
    if (typeof body.message !== 'string' || body.message.trim().length === 0 || body.message.length > 2000) {
      return 'El mensaje debe tener entre 1 y 2000 caracteres.';
    }
    if (body.actionUrl !== undefined && body.actionUrl !== null && body.actionUrl !== '') {
      const url = String(body.actionUrl).trim();
      const isSafeRelative = url.startsWith('/') && !url.startsWith('//');
      const isSafeHttp = /^https?:\/\//i.test(url);
      if ((!isSafeRelative && !isSafeHttp) || url.length > 512) {
        return 'actionUrl invalida. Solo se permiten rutas internas o URLs http/https.';
      }
    }
    if (body.metadata !== undefined && body.metadata !== null) {
      if (typeof body.metadata !== 'object' || Array.isArray(body.metadata)) {
        return 'metadata debe ser un objeto JSON valido.';
      }
      if (JSON.stringify(body.metadata).length > 4096) {
        return 'metadata excede el limite permitido (4096 bytes).';
      }
    }
    return null;
  }),
  validateUuidBody(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { profileId: targetProfileId, title, message, category, type, actionUrl, metadata } = req.body;

    // Control de emision de notificaciones (NOTIF-02):
    // Prestatario: solo puede emitir avisos a su propio buzon.
    // Personal administrativo ('supervisor', 'admin'): puede emitir avisos a cualquier perfil.
    let recipientProfileId: string;
    if (req.actor!.role === 'borrower') {
      recipientProfileId = requireProfileId(req);
    } else if (req.actor!.role === 'staff') {
      const staffRole = req.actor!.staffRole;
      if (['supervisor', 'admin'].includes(staffRole || '')) {
        recipientProfileId = String(targetProfileId);
      } else {
        res.status(403).json({
          success: false,
          error: 'No tiene permisos para emitir notificaciones administrativas.',
        });
        return;
      }
    } else {
      res.status(403).json({ success: false, error: 'Rol no autorizado.' });
      return;
    }

    const notif = await notificationService.createNotification({
      profileId: recipientProfileId,
      title: String(title),
      message: String(message),
      category,
      type,
      actionUrl,
      metadata,
    });

    const response: ApiResponse = {
      success: true,
      data: notif,
      message: 'Notificación enviada exitosamente.',
    };

    res.json(response);
  })
);

/**
 * PATCH /api/notifications/:id/read
 * Marcar notificación como leída
 */
notificationRouter.patch(
  '/:id/read',
  validateParams(['id']),
  validateUuidParams(['id']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const actorProfileId = requireProfileId(req);

    // El service valida que la notificacion pertenezca al perfil, pero se
    // le pasa el id del actor para que no pueda marcar ajenas.
    const notif = await notificationService.markAsRead(id, actorProfileId);

    const response: ApiResponse = {
      success: true,
      data: notif,
      message: 'Notificación marcada como leída.',
    };

    res.json(response);
  })
);

/**
 * POST /api/notifications/mark-all-read
 * Marcar todas las notificaciones como leídas
 */
notificationRouter.post(
  '/mark-all-read',
  validateBody(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const profileId = requireProfileId(req);

    const result = await notificationService.markAllAsRead(profileId);

    const response: ApiResponse = {
      success: true,
      message: 'Todas las notificaciones fueron marcadas como leídas.',
      updatedCount: result.count,
    };

    res.json(response);
  })
);

/**
 * POST /api/notifications/push-subscription
 * Registrar suscripción Web Push
 */
notificationRouter.post(
  '/push-subscription',
  validateBody(['profileId', 'subscription'], (body) => {
    if (!body.subscription || typeof body.subscription !== 'object' || !body.subscription.endpoint) {
      return 'Suscripción Web Push inválida (endpoint es requerido).';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { subscription } = req.body;
    const profileId = requireProfileId(req);

    const result = await notificationService.registerPushSubscription(profileId, subscription);

    const response: ApiResponse = {
      ...result,
      data: result,
    };

    res.json(response);
  })
);
