import { query } from '../config/db.js';

export interface CreateNotificationParams {
  profileId: string;
  type?: string;
  category?: 'payments' | 'loans' | 'security' | 'general';
  title: string;
  message: string;
  actionUrl?: string;
  metadata?: Record<string, any>;
}

export interface WebPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

// In-memory web push subscriptions map
const pushSubscriptions = new Map<string, WebPushSubscription[]>();

export const notificationService = {
  /**
   * Crear y guardar notificación in-app en PostgreSQL
   */
  async createNotification(params: CreateNotificationParams) {
    const validTypes = ['payment', 'loan', 'kyc', 'transfer', 'security', 'promo'];
    const safeType = validTypes.includes(params.type || '') ? params.type : 'security';
    const safeCategory = params.category || 'general';

    const res = await query(
      `INSERT INTO public.ubii_notifications (
        profile_id, type, category, title, body, action_url, metadata, is_read
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, false)
      RETURNING id, profile_id, type, category, title, body as message, action_url, metadata, is_read as read, created_at`,
      [
        params.profileId,
        safeType,
        safeCategory,
        params.title,
        params.message,
        params.actionUrl || null,
        JSON.stringify(params.metadata || {}),
      ]
    );

    // Si tiene suscripción Web Push activa, despachar notificación simulada
    const subs = pushSubscriptions.get(params.profileId);
    if (subs && subs.length > 0) {
      console.log(`[WebPush] Dispatched push payload to ${subs.length} active subscription(s) for user ${params.profileId}`);
    }

    return res.rows[0];
  },

  /**
   * Listar notificaciones de un usuario con filtro por categoría
   */
  async getNotifications(profileId: string, category?: string) {
    let sql = `
      SELECT id, profile_id, type, category, title, body as message, action_url, metadata, is_read as read, created_at
      FROM public.ubii_notifications
      WHERE profile_id = $1
    `;
    const params: any[] = [profileId];

    if (category && category !== 'all') {
      sql += ` AND (category = $2 OR type = $2)`;
      params.push(category);
    }

    sql += ` ORDER BY created_at DESC LIMIT 50`;

    const res = await query(sql, params);

    const countRes = await query(
      `SELECT count(*) as unread_count FROM public.ubii_notifications WHERE profile_id = $1 AND is_read = false`,
      [profileId]
    );

    const unreadCount = parseInt(countRes.rows[0]?.unread_count || '0', 10);

    return {
      notifications: res.rows,
      unreadCount,
    };
  },

  /**
   * Marcar notificación específica como leída
   */
  async markAsRead(notificationId: string, profileId?: string) {
    let sql = `UPDATE public.ubii_notifications SET is_read = true WHERE id = $1`;
    const params: any[] = [notificationId];

    if (profileId) {
      sql += ` AND profile_id = $2`;
      params.push(profileId);
    }

    const res = await query(
      `${sql} RETURNING id, profile_id, type, category, title, body as message, is_read as read, created_at`,
      params
    );
    return res.rows[0] || null;
  },

  /**
   * Marcar todas las notificaciones de un usuario como leídas
   */
  async markAllAsRead(profileId: string) {
    const res = await query(
      `UPDATE public.ubii_notifications SET is_read = true WHERE profile_id = $1 RETURNING id`,
      [profileId]
    );
    return { count: res.rowCount };
  },

  /**
   * Registrar suscripción Web Push del navegador
   */
  async registerPushSubscription(profileId: string, subscription: WebPushSubscription) {
    const existing = pushSubscriptions.get(profileId) || [];
    const filtered = existing.filter((s) => s.endpoint !== subscription.endpoint);
    filtered.push(subscription);
    pushSubscriptions.set(profileId, filtered);

    return {
      success: true,
      registeredEndpoints: filtered.length,
      message: 'Suscripción Web Push registrada exitosamente para el dispositivo.',
    };
  },
};
