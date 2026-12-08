import { Request, Response } from 'express';
import rateLimit, { type Options } from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';

/**
 * Rate limiting (A8).
 *
 * El sistema no tenia NINGUN limite de peticiones. El OTP tenia
 * anti-fuerza-bruta en base de datos (3 intentos), pero el resto de la API
 * era ilimitada: se podian crear usuarios sin parar via /auth/v1/signup,
 * spamear reportes de pago o disparar originaciones de credito.
 *
 * La clave de identificacion combina actor e IP: dos prestatarios distintos
 * en la misma red (una agencia, un coworking, un movil compartido) no deben
 * agotarse el limite del otro, y un atacante con muchas IPs no debe poder
 * evadir el limite cambiando de direccion.
 */

/**
 * Normaliza una direccion IP para usarla como clave.
 *
 * En IPv6 un unico usuario puede tener un /64 completo asignado (los
 * rangos de telefonia movil son /64): usar la direccion completa penalizaria
 * a personas distintas que comparten el mismo prefijo. Se conservan los
 * primeros 4 grupos (el /64) y se ignoran los ultimos 2, que son los que
 * rotan.
 *
 * En IPv4 la direccion se usa tal cual.
 */
export function normalizeIp(rawIp: string | undefined): string {
  if (!rawIp) return 'unknown';

  const ip = rawIp.trim();

  // IPv4 con mapeo IPv4-compatible (::ffff:1.2.3.4)
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];

  if (ip.includes(':')) {
    const groups = ip.split(':').filter(Boolean);
    if (groups.length >= 8) {
      return `${groups.slice(0, 4).join(':')}::/64`;
    }
    return ip;
  }

  return ip;
}

/**
 * Clave por actor ya resuelto por `requireAuth` / `requireStaff`.
 *
 * Es la clave mas precisa: el perfil o el registro de personal es estable y
 * compartido por todos los dispositivos del mismo usuario.
 */
function actorKey(req: Request): string | null {
  const actor = (req as any).actor;

  if (actor?.profileId) return `p:${actor.profileId}`;
  if (actor?.staffId) return `s:${actor.staffId}`;
  if (actor?.authUserId) return `u:${actor.authUserId}`;

  return null;
}

/**
 * Clave por token, para cuando el limitador corre ANTES de `requireAuth`.
 *
 * El limitador global se monta a nivel de `/api`, es decir antes de que
 * ningun router haya resuelto el actor. Sin esto, la clave caeria siempre a
 * la IP: dos prestatarios tras el mismo NAT se consumirian mutuamente el
 * limite y un atacante con muchas IPs lo evadiria cambiando de direccion.
 *
 * El token se verifica con la MISMA firma HS256 y el MISMO secret que usa
 * `requireAuth`. Decodificarlo sin verificar seria un hole: un atacante
 * falsificaria el `sub` en un token inventado para repartirse el limite.
 *
 * La validacion completa (issuer, expiracion, rol) la hace `requireAuth`:
 * aqui solo se comprueba que la firma sea genuina para no usar el token
 * como clave por un usuario que no existe.
 */
async function tokenKey(req: Request): Promise<string | null> {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const secret = config.supabase.jwtSecret;
  if (!secret) return null;

  try {
    const claims = jwt.verify(match[1], secret, {
      algorithms: ['HS256'],
    }) as { sub?: string };

    return claims.sub ? `u:${claims.sub}` : null;
  } catch {
    // Token invalido o expirado: no es una identidad usable. La peticion
    // sera rechazada igualmente por `requireAuth`.
    return null;
  }
}

/**
 * Clave por IP, para las rutas donde todavia no hay actor ni token.
 */
function ipKey(req: Request): string {
  return `ip:${normalizeIp(req.ip)}`;
}

/**
 * Resuelve la identidad del actor para las claves del limitador.
 *
 * Prioridad:
 *   1. El actor resuelto por el middleware de autenticacion (si ya corrio).
 *   2. El `sub` del token verificado (si el limitador va antes de la
 *      autenticacion).
 *   3. La IP normalizada.
 */
export async function resolveRateLimitKey(req: Request): Promise<string> {
  const fromActor = actorKey(req);
  if (fromActor) return fromActor;

  const fromToken = await tokenKey(req);
  if (fromToken) return fromToken;

  return ipKey(req);
}

/**
 * Crea un limitador con el limite indicado.
 */
export function createLimiter(options: {
  windowMs: number;
  limit: number;
  name: string;
  message: string;
  keyBy?: (req: Request) => string | Promise<string>;
}) {
  const opts: Partial<Options> = {
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // La clave la genera `resolveRateLimitKey`, no la libreria: por eso no
    // hace falta `ipv6Subnet` (la normalizacion a /64 la hace `normalizeIp`).
    keyGenerator: options.keyBy || resolveRateLimitKey,
    handler: (req: Request, res: Response) => {
      res.setHeader('Retry-After', Math.ceil(options.windowMs / 1000));
      res.status(429).json({
        success: false,
        error: options.message,
        retryAfterSeconds: Math.ceil(options.windowMs / 1000),
        limit: options.limit,
      });
    },
  };

  const limiter = rateLimit(opts);
  (limiter as any).limiterName = options.name;
  return limiter;
}

const HOUR = 60 * 60 * 1000;
const FIFTEEN_MIN = 15 * 60 * 1000;

/**
 * Limite global: red de seguridad para toda la API.
 *
 * 300 peticiones por 15 minutos y por actor. Holgado para el uso normal
 * de la PWA (unas 10 llamadas por pantalla) y corta los barridos
 * automatizados.
 *
 * Se monta sobre `/api` ANTES de los routers, asi que la clave se resuelve
 * desde el token verificado (no desde `req.actor`, que todavia no existe).
 */
export const globalLimiter = createLimiter({
  windowMs: FIFTEEN_MIN,
  limit: 300,
  name: 'global',
  message: 'Demasiadas peticiones. Intenta de nuevo en unos minutos.',
});

/**
 * Limite por IP para las rutas publicas (sin sesion resuelta).
 *
 * Se usa en las rutas que no requieren sesion y que no firman peticiones
 * con el actor: cotizacion BCV y webhook de Binance Pay.
 */
export const publicLimiter = createLimiter({
  windowMs: HOUR,
  limit: 120,
  name: 'public',
  message: 'Demasiadas peticiones desde este dispositivo.',
  keyBy: ipKey,
});

/**
 * Reporte de pago: 10 por hora por prestatario.
 *
 * Es la ruta mas sensible a abuso: un pago no aprobado solo genera una
 * fila en 'pending_review' y una notificacion al cliente. Con 10 por hora
 * el volumen legitimo esta cubierto y el ruido se corta.
 */
export const paymentReportLimiter = createLimiter({
  windowMs: HOUR,
  limit: 10,
  name: 'payment-report',
  message:
    'Has reportado demasiados pagos. Espera a que la mesa de control concilie los anteriores.',
});

/**
 * Solicitud de credito: 5 por hora por prestatario.
 */
export const loanRequestLimiter = createLimiter({
  windowMs: HOUR,
  limit: 5,
  name: 'loan-request',
  message: 'Has solicitado demasiados creditos. Intenta de nuevo mas tarde.',
});

/**
 * Desembolso del prestamista: 20 por hora por prestamista.
 */
export const disbursementLimiter = createLimiter({
  windowMs: HOUR,
  limit: 20,
  name: 'disbursement',
  message: 'Has originado demasiados creditos. Intenta de nuevo mas tarde.',
});

/**
 * Transferencia P2P: 10 por hora por prestatario.
 */
export const transferLimiter = createLimiter({
  windowMs: HOUR,
  limit: 10,
  name: 'transfer',
  message: 'Has realizado demasiadas transferencias. Intenta de nuevo mas tarde.',
});

/**
 * Operacion sensible de la mesa de control (aprobar/rechazar).
 *
 * 60 por hora por prestamista: suficiente para una jornada de
 * conciliacion, insuficiente para automatizar aprobaciones.
 */
export const complianceLimiter = createLimiter({
  windowMs: HOUR,
  limit: 60,
  name: 'compliance',
  message: 'Has superado el limite de operaciones de mesa de control.',
});

/**
 * Endpoints publicos de autenticacion (/api/auth/*).
 * 20 intentos por ventana de 15 minutos por IP normalizada.
 */
export const authLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  name: 'auth',
  message: 'Demasiados intentos de autenticacion. Intenta de nuevo en unos minutos.',
  keyBy: (req: Request) => `auth:${normalizeIp(req.ip)}`,
});

/**
 * Busqueda de destinatarios P2P (anti-scraping / enumeracion).
 */
export const lookupLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  name: 'p2p-lookup',
  message: 'Has superado el limite de consultas de destinatarios. Intenta mas tarde.',
});

/**
 * Registro de cobranzas en campo.
 */
export const collectionLimiter = createLimiter({
  windowMs: HOUR,
  limit: 60,
  name: 'field-collection',
  message: 'Has superado el limite horario de registro de cobranzas.',
});
