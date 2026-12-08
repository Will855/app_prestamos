import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { query } from '../config/db.js';
import { getEffectivePermissions } from '../services/permissionService.js';
import { AppError } from './errorHandler.js';

/**
 * Identidad confirmada de quien invoca el API.
 *
 * `role` distingue los bounded contexts:
 *  - 'borrower' : prestatario, mapeado 1:1 a ubii_profiles.
 *  - 'staff'    : prestamista / mesa de control, mapeado a ubii_staff.
 */
export interface AuthenticatedActor {
  authUserId: string;
  email: string;
  role: 'borrower' | 'staff';
  profileId?: string;
  staffId?: string;
  staffRole?: string;
  branchId?: string;
  /** Permisos efectivos del personal (rol + excepciones por usuario). */
  permissions?: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: AuthenticatedActor;
    }
  }
}

interface SupabaseClaims {
  sub?: string;
  email?: string;
  role?: string;
  exp?: number;
  iat?: number;
  aud?: string | string[];
  app_metadata?: Record<string, unknown>;
}

/**
 * Valida un access token JWT emitido por Supabase GoTrue.
 *
 * Se valida localmente con HS256 contra SUPABASE_JWT_SECRET. Si el secret no
 * esta configurado se recurre a la API de introspecion de GoTrue, de modo que
 * el sistema no queda abierto si alguien despliega sin el secret.
 */
async function verifyAccessToken(token: string): Promise<SupabaseClaims> {
  if (config.supabase.jwtSecret) {
    try {
      const decoded = jwt.verify(token, config.supabase.jwtSecret, {
        algorithms: ['HS256'],
        // El issuer del token es el de la URL PUBLICA de Supabase (la que ve
        // el navegador), no el de la URL interna de Docker. Validarlo contra
        // la interna rechazaba todos los tokens en produccion.
        issuer: `${config.supabase.publicUrl}/auth/v1`,
      }) as SupabaseClaims;

      if (!decoded.sub) {
        throw new Error('Token sin claim "sub".');
      }
      return decoded;
    } catch (err: any) {
      // GoTrue puede firmar con ES256 (clave EC publica en GOTRUE_JWT_KEYS)
      // en vez de HS256 con el secret compartido. En ese caso el token NO es
      // invalido: solo cambio el algoritmo de verificacion.
      //
      // Si el fallo es de ALGORITMO, se cae a la introspeccion contra
      // GoTrue, que valida la firma con la clave publica del servidor de
      // auth. Cualquier otro error (firma invalida, expirado) se rechaza
      // de inmediato.
      if (!/invalid algorithm/i.test(err?.message || '')) {
        throw new AppError(`Token de sesion invalido o expirado: ${err.message}`, 401);
      }
    }
  }

  // Fallback: introspeccion contra GoTrue.
  // Necesaria cuando GoTrue firma con ES256/RS256 en lugar de HS256.
  try {
    const res = await fetch(`${config.supabase.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: config.supabase.anonKey,
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      throw new AppError('Token de sesion invalido o expirado.', 401);
    }

    const user = (await res.json()) as { id: string; email?: string };
    return { sub: user.id, email: user.email };
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    throw new AppError('No fue posible validar la sesion del usuario.', 401);
  }
}

/**
 * Resuelve el rol efectivo del actor consultando ubii_staff y ubii_profiles.
 *
 * La precedencia es staff sobre borrower: una cuenta con fila en ubii_staff
 * opera el back-office, aunque tenga tambien un perfil de prestatario.
 */
async function resolveActor(claims: SupabaseClaims): Promise<AuthenticatedActor> {
  const authUserId = claims.sub!;
  const email = (claims.email || '').toLowerCase();

  const staffRes = await query(
    `SELECT id, role, branch_id, status, full_name, email
       FROM public.ubii_staff
      WHERE auth_user_id = $1 AND status = 'active'
      LIMIT 1`,
    [authUserId]
  );

  if (staffRes.rowCount && staffRes.rows[0]) {
    const s = staffRes.rows[0];
    return {
      authUserId,
      email: s.email || email,
      role: 'staff',
      staffId: s.id,
      staffRole: s.role,
      branchId: s.branch_id || undefined,
    };
  }

  const profileRes = await query(
    `SELECT id FROM public.ubii_profiles WHERE auth_user_id = $1 LIMIT 1`,
    [authUserId]
  );

  if (profileRes.rowCount && profileRes.rows[0]) {
    return {
      authUserId,
      email,
      role: 'borrower',
      profileId: profileRes.rows[0].id,
    };
  }

  throw new AppError(
    'La cuenta autenticada no tiene perfil de prestatario ni registro de personal asociado.',
    403
  );
}

/**
 * Exige una sesion valida. Popula req.actor.
 */
export const requireAuth = (req: Request, _res: Response, next: NextFunction): void => {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    next(new AppError('Se requiere un token de sesion (Authorization: Bearer).', 401));
    return;
  }

  verifyAccessToken(match[1])
    .then((claims) => resolveActor(claims))
    .then((actor) => {
      req.actor = actor;
      next();
    })
    .catch(next);
};

/**
 * Exige una sesion de personal (prestamista / mesa de control).
 */
export const requireStaff = (req: Request, res: Response, next: NextFunction): void => {
  requireAuth(req, res, (err?: any) => {
    if (err) {
      next(err);
      return;
    }
    if (req.actor?.role !== 'staff') {
      next(new AppError('Esta operacion esta reservada al personal autorizado.', 403));
      return;
    }
    next();
  });
};

/**
 * Exige un rol de personal concreto (o una lista de roles).
 */
export const requireStaffRole = (...roles: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    requireStaff(req, res, (err?: any) => {
      if (err) {
        next(err);
        return;
      }
      const actorRole = req.actor?.staffRole;
      if (!actorRole || !roles.includes(actorRole)) {
        next(
          new AppError(
            `Acceso restringido. Se requiere uno de estos roles: ${roles.join(', ')}.`,
            403
          )
        );
        return;
      }
      next();
    });
  };
};

/**
 * Permisos efectivos del actor de personal.
 *
 * Se resuelven UNA vez por peticion y se cachean en el actor: la resolucion
 * vive en la base (`get_ubii_staff_permissions`), no en el codigo, para que
 * el negocio pueda conceder o quitar permisos sin tocar el backend.
 */
async function resolvePermissions(actor: AuthenticatedActor): Promise<string[]> {
  if (actor.permissions) {
    return actor.permissions;
  }
  if (!actor.staffId) {
    actor.permissions = [];
    return actor.permissions;
  }

  const effective = await getEffectivePermissions(actor.staffId);
  actor.permissions = effective.permissions;
  return actor.permissions;
}

/**
 * Exige que el actor de personal tenga TODOS los permisos indicados.
 *
 * Granularidad fina: `requirePermission('kyc.approve')` deja pasar al
 * oficial de KYC y al supervisor, pero no al prestamista de cobranza ni a
 * un analyst al que el admin le haya revocado ese permiso concreto.
 */
export const requirePermission = (...permissions: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    requireStaff(req, res, (err?: any) => {
      if (err) {
        next(err);
        return;
      }

      const actor = req.actor!;
      resolvePermissions(actor)
        .then((granted) => {
          const missing = permissions.filter((p) => !granted.includes(p));
          if (missing.length > 0) {
            next(
              new AppError(
                `Acceso restringido: falta el permiso ${missing.join(', ')}.`,
                403
              )
            );
            return;
          }
          next();
        })
        .catch(next);
    });
  };
};

/**
 * Exige que el actor de personal tenga AL MENOS UNO de los permisos.
 *
 * Se usa en las puertas que abren un modulo completo (por ejemplo, la mesa
 * de control: con `kyc.pending.read` o con `payments.pending.read` basta
 * para entrar, y dentro cada boton se filtra por su propio permiso).
 */
export const requireAnyPermission = (...permissions: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    requireStaff(req, res, (err?: any) => {
      if (err) {
        next(err);
        return;
      }

      const actor = req.actor!;
      resolvePermissions(actor)
        .then((granted) => {
          if (!permissions.some((p) => granted.includes(p))) {
            next(
              new AppError(
                `Acceso restringido: se requiere uno de estos permisos: ${permissions.join(', ')}.`,
                403
              )
            );
            return;
          }
          next();
        })
        .catch(next);
    });
  };
};

/**
 * Devuelve el profileId del actor autenticado.
 * Un actor de personal sin profileId propio no puede operar como prestatario.
 */
export function requireProfileId(req: Request): string {
  if (!req.actor) {
    throw new AppError('No hay actor autenticado en la peticion.', 401);
  }
  if (!req.actor.profileId) {
    throw new AppError('La sesion actual no corresponde a un prestatario.', 403);
  }
  return req.actor.profileId;
}
