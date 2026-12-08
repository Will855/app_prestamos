import { query, supabaseAdmin } from '../config/db.js';
import { emailService } from './emailService.js';
import { notificationService } from './notificationService.js';
import { frappeService } from './frappeService.js';
import { PendingKycItem } from '../types/index.js';
import { AppError } from '../middlewares/errorHandler.js';

const STORAGE_REF_PREFIX = 'storage://kyc-documents/';

async function resolveKycPhotoUrl(rawUrl?: string): Promise<string | undefined> {
  if (!rawUrl || !rawUrl.startsWith(STORAGE_REF_PREFIX) || !supabaseAdmin) {
    return rawUrl;
  }

  const objectPath = rawUrl.slice(STORAGE_REF_PREFIX.length);
  const { data, error } = await supabaseAdmin.storage
    .from('kyc-documents')
    .createSignedUrl(objectPath, 60);

  if (error || !data?.signedUrl) {
    console.warn(`[KYC Storage] No se pudo firmar URL para ${objectPath}:`, error?.message);
    return rawUrl;
  }
  return data.signedUrl;
}

export const kycService = {
  /**
   * Obtener lista de clientes con verificación de identidad pendiente de revisión
   */
  async getPendingKycList(): Promise<PendingKycItem[]> {
    const sql = `
      SELECT 
        k.id as verification_id,
        p.id as profile_id,
        p.cedula_type,
        p.cedula_number,
        p.first_name,
        p.last_name,
        p.full_name,
        p.phone,
        p.email,
        p.occupation,
        p.monthly_income,
        p.birth_date,
        k.status as kyc_status,
        COALESCE(k.document_photo_url, p.document_photo_url, 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=600&q=80') as document_photo_url,
        COALESCE(k.selfie_photo_url, p.selfie_photo_url, 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=600&q=80') as selfie_photo_url,
        COALESCE(k.submitted_at, p.created_at) as submitted_at,
        cl.total_limit,
        cl.tier
      FROM public.ubii_profiles p
      LEFT JOIN public.ubii_kyc_verifications k ON k.profile_id = p.id
      LEFT JOIN public.ubii_credit_lines cl ON cl.profile_id = p.id
      WHERE p.kyc_status = 'pending_review' OR k.status = 'pending_review'
      ORDER BY COALESCE(k.submitted_at, p.created_at) DESC
    `;

    const result = await query(sql);
    const rows = result.rows as PendingKycItem[];

    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        document_photo_url: await resolveKycPhotoUrl(row.document_photo_url),
        selfie_photo_url: await resolveKycPhotoUrl(row.selfie_photo_url),
      }))
    );
  },

  /**
   * Aprobar verificación KYC ejecutando auditoría, notificación por correo y activación de línea
   */
  async approveKyc(
    profileId: string,
    notes: string = 'Aprobado por el analista de mesa de control Ubii',
    reviewerId?: string,
    riskScore: number = 10,
    ipAddress?: string,
    userAgent?: string
  ): Promise<{ rpcResult: any; profile?: any }> {
    if (!profileId) {
      throw new AppError('profileId es requerido para aprobar la verificación KYC.', 400);
    }

    // 1. Invocar RPC PostgreSQL para aprobación atómica, registro del reviewer y activación de línea
    const rpcRes = await query(
      `SELECT public.approve_ubii_kyc($1, $2, $3, $4) as result`,
      [profileId, notes, reviewerId || null, riskScore || 10]
    );
    const rpcResult = rpcRes.rows[0]?.result;

    // 1.b Registrar metadata de no-repudio (Ley de Mensajes de Datos y Firmas Electrónicas)
    if (ipAddress || userAgent) {
      await query(
        `UPDATE public.ubii_audit_logs 
         SET ip_address = COALESCE($1, ip_address),
             user_agent = COALESCE($2, user_agent),
             metadata = metadata || jsonb_build_object('legal_framework', 'Ley de Mensajes de Datos y Firmas Electrónicas')
         WHERE target_profile_id = $3 AND action = 'APPROVE_KYC' AND created_at >= NOW() - INTERVAL '1 minute'`,
        [ipAddress || null, userAgent || null, profileId]
      );
    }

    // 2. Obtener datos del perfil para notificar
    const profileRes = await query(
      `SELECT p.id, p.full_name, p.cedula_type, p.cedula_number, p.phone, p.email, p.occupation, cl.total_limit 
       FROM public.ubii_profiles p
       LEFT JOIN public.ubii_credit_lines cl ON cl.profile_id = p.id
       WHERE p.id = $1`,
      [profileId]
    );

    let profileData: any = null;

    if (profileRes.rowCount && profileRes.rows[0]) {
      profileData = profileRes.rows[0];
      const { full_name, email, total_limit, cedula_type, cedula_number, phone, occupation } = profileData;
      const limitAmount = Number(total_limit || 50.0);

      // 3. Notificación in-app
      await notificationService.createNotification({
        profileId,
        type: 'kyc',
        category: 'security',
        title: '🎉 ¡Identidad Verificada y Aprobada!',
        message: `Tu verificación KYC fue aprobada por la mesa de control. Tu línea de crédito de $${limitAmount.toFixed(2)} USD ha sido activada.`,
      });

      // 4. Notificación por correo electrónico (Mailpit / SMTP)
      if (email) {
        await emailService.sendKycApprovedEmail(email, full_name, limitAmount);
      }

      // 5. Sincronización automática con Frappe Core / ERPNext (Customer)
      try {
        await frappeService.syncCustomer({
          id: profileId,
          fullName: full_name,
          cedula: `${cedula_type}-${cedula_number}`,
          email,
          phone,
          occupation,
        });
      } catch (frappeErr: any) {
        console.warn('Frappe sync warning:', frappeErr.message);
      }
    }

    return {
      rpcResult,
      profile: profileData,
    };
  },

  /**
   * Rechazar verificación KYC con motivo documentado
   */
  async rejectKyc(
    profileId: string,
    reason: string = 'Documento ilegible o selfie no coincide',
    reviewerId?: string,
    ipAddress?: string,
    userAgent?: string
  ): Promise<{ rpcResult: any; profile?: any }> {
    if (!profileId) {
      throw new AppError('profileId es requerido para rechazar la verificación KYC.', 400);
    }

    // 1. Invocar RPC PostgreSQL para rechazo con trazabilidad del revisor
    const rpcRes = await query(
      `SELECT public.reject_ubii_kyc($1, $2, $3) as result`,
      [profileId, reason, reviewerId || null]
    );
    const rpcResult = rpcRes.rows[0]?.result;

    // 1.b Actualizar auditoría con IP y User Agent
    if (ipAddress || userAgent) {
      await query(
        `UPDATE public.ubii_audit_logs 
         SET ip_address = COALESCE($1, ip_address),
             user_agent = COALESCE($2, user_agent),
             metadata = metadata || jsonb_build_object('legal_framework', 'Ley de Mensajes de Datos y Firmas Electrónicas')
         WHERE target_profile_id = $3 AND action = 'REJECT_KYC' AND created_at >= NOW() - INTERVAL '1 minute'`,
        [ipAddress || null, userAgent || null, profileId]
      );
    }

    // 2. Obtener datos del perfil para notificar
    const profileRes = await query(
      `SELECT id, full_name, email FROM public.ubii_profiles WHERE id = $1`,
      [profileId]
    );

    let profileData: any = null;

    if (profileRes.rowCount && profileRes.rows[0]) {
      profileData = profileRes.rows[0];
      const { full_name, email } = profileData;

      // 3. Notificación in-app
      await notificationService.createNotification({
        profileId,
        type: 'kyc',
        category: 'security',
        title: '⚠️ Verificación KYC Requiere Atención',
        message: `Tu solicitud fue observada: "${reason}". Por favor sube nuevamente tus recaudos en la app.`,
      });

      // 4. Notificación por correo
      if (email) {
        await emailService.sendKycRejectedEmail(email, full_name, reason);
      }
    }

    return {
      rpcResult,
      profile: profileData,
    };
  },
};
