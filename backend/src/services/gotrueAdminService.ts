import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { AppError } from '../middlewares/errorHandler.js';

/**
 * Cliente administrativo de GoTrue (Supabase Auth).
 *
 * El navegador NUNCA habla con la Admin API: el nginx de la PWA bloquea
 * /auth/v1/admin/. Todas las altas de personal pasan por aqui, desde el
 * backend, con la llave de servicio.
 */

export function getGoTrueBase(): string {
  const raw = (process.env.GOTRUE_URL || config.supabase.url || '').replace(/\/+$/, '');
  if (!raw) {
    throw new AppError('Servicio de autenticacion no configurado.', 503);
  }
  if (/^https?:\/\/([^/]*gotrue[^/]*|[^/:]+:9999|127\.0\.0\.1:5435|localhost:5435)$/i.test(raw)) {
    return raw;
  }
  return raw.endsWith('/auth/v1') ? raw : `${raw}/auth/v1`;
}

export function getServiceRoleToken(): string {
  if (config.supabase.serviceRoleKey) {
    return config.supabase.serviceRoleKey;
  }
  if (config.supabase.jwtSecret) {
    return jwt.sign(
      { role: 'service_role', aud: 'authenticated' },
      config.supabase.jwtSecret,
      { algorithm: 'HS256', expiresIn: '5m' }
    );
  }
  throw new AppError('Credenciales administrativas de Supabase no configuradas.', 503);
}

/**
 * Crea un usuario de autenticacion (sin pasar por el registro publico).
 */
export async function createGoTrueUser(
  email: string,
  password: string,
  userMetadata: Record<string, unknown>
): Promise<string> {
  const token = getServiceRoleToken();

  const res = await fetch(`${getGoTrueBase()}/admin/users`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: token,
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: userMetadata,
    }),
    signal: AbortSignal.timeout(8000),
  });

  const payload = (await res.json().catch(() => ({}))) as any;

  if (!res.ok || !payload?.id) {
    const rawMsg = String(payload?.msg || payload?.message || payload?.error_description || '');
    if (/already|registered|exists/i.test(rawMsg)) {
      throw new AppError('El correo electronico ya se encuentra registrado.', 409);
    }
    throw new AppError(rawMsg || 'No se pudo crear la cuenta de autenticacion.', 400);
  }

  return String(payload.id);
}

/**
 * Revierte un usuario de autenticacion recien creado (por ejemplo, si la
 * escritura en la base de datos fallo despues).
 */
export async function deleteGoTrueUser(userId: string): Promise<void> {
  try {
    const token = getServiceRoleToken();
    await fetch(`${getGoTrueBase()}/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: token,
      },
      signal: AbortSignal.timeout(5000),
    });
  } catch (err: any) {
    console.warn('[Auth] No se pudo revertir usuario GoTrue tras error de registro:', err?.message);
  }
}
