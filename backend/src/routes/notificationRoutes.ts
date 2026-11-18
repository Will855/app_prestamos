import { Router, Request, Response } from 'express';
import { notificationService } from '../services/notificationService.js';
import { validateBody, validateParams } from '../middlewares/validateRequest.js';
import { asyncHandler } from '../middlewares/errorHandler.js';
import { ApiResponse, NotificationDto } from '../types/index.js';

export const notificationRouter = Router();

/**
 * GET /api/notifications/:profileId
 * Listar notificaciones del usuario con badge de no leídas y filtro por categoría
 */
notificationRouter.get(
  '/:profileId',
  validateParams(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const profileId = String(req.params.profileId);
    const category = req.query.category ? String(req.query.category) : undefined;

    const result = await notificationService.getNotifications(profileId, category);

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
  validateBody<NotificationDto>(['profileId', 'title', 'message']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { profileId, title, message, category, type, actionUrl, metadata } = req.body;

    const notif = await notificationService.createNotification({
      profileId: String(profileId),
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
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    const profileId = req.body.profileId ? String(req.body.profileId) : undefined;

    const notif = await notificationService.markAsRead(id, profileId);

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
    const { profileId } = req.body;

    const result = await notificationService.markAllAsRead(String(profileId));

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
    const { profileId, subscription } = req.body;

    const result = await notificationService.registerPushSubscription(String(profileId), subscription);

    const response: ApiResponse = {
      ...result,
      data: result,
    };

    res.json(response);
  })
);
