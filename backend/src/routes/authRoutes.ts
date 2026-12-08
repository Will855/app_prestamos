import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { query } from '../config/db.js';
import { config } from '../config/env.js';
import { validateBody } from '../middlewares/validateRequest.js';
import { asyncHandler, AppError } from '../middlewares/errorHandler.js';
import { emailService } from '../services/emailService.js';
import {
  createGoTrueUser,
  deleteGoTrueUser,
  getGoTrueBase,
  getServiceRoleToken,
} from '../services/gotrueAdminService.js';
import { ApiResponse } from '../types/index.js';

export const authRouter = Router();

function normalizePhoneInput(raw: string): string {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('58') && d.length === 12) {
    d = `0${d.slice(2)}`;
  } else if (d.length === 10 && /^(412|414|424|416|426)/.test(d)) {
    d = `0${d}`;
  }
  return d;
}

function normalizeCedulaInput(raw: string): string {
  return String(raw || '').replace(/\D/g, '').replace(/^0+/, '');
}

async function signInWithGoTruePassword(email: string, password: string): Promise<any> {
  const apiKey = config.supabase.anonKey || getServiceRoleToken();
  const res = await fetch(`${getGoTrueBase()}/token?grant_type=password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: apiKey,
    },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(8000),
  });

  const payload = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !payload?.access_token) {
    return null;
  }
  return payload;
}

/**
 * POST /api/auth/send-otp
 * Genera OTP con CSPRNG y almacenamiento SHA-256 en PostgreSQL.
 * Nunca expone el codigo en respuestas HTTP de produccion.
 */
authRouter.post(
  '/send-otp',
  validateBody(['identifier']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const rawId = String(req.body.identifier || '').trim();
    const cleanId = rawId.includes('@') ? rawId.toLowerCase() : normalizePhoneInput(rawId);

    const rpcRes = await query(
      `SELECT public.send_ubii_otp($1) AS result`,
      [cleanId]
    );
    const data = rpcRes.rows[0]?.result;

    if (!data || data.success === false) {
      throw new AppError(data?.error || data?.message || 'No se pudo generar el codigo OTP.', 400);
    }

    if (cleanId.includes('@')) {
      const devCode = data.code ? String(data.code) : '';
      if (devCode) {
        try {
          await emailService.sendMail(
            cleanId,
            'Tu codigo de verificacion Ubii',
            `<div style="font-family:sans-serif;padding:24px;background:#0B0E14;color:#fff;border-radius:12px;">
              <h2 style="color:#00F0FF;">Codigo de Verificacion Ubii</h2>
              <p>Usa este codigo para confirmar tu identidad (expira en 5 minutos):</p>
              <div style="font-size:28px;font-weight:800;letter-spacing:6px;margin:16px 0;">${devCode}</div>
            </div>`
          );
        } catch (err: any) {
          console.warn('[Auth] No se pudo enviar OTP por correo:', err?.message);
        }
      }
    }

    const responsePayload: Record<string, any> = {
      success: true,
      expiresInSeconds: data.expiresInSeconds || 300,
      message: data.message || 'Codigo enviado correctamente.',
    };

    // Solo desarrollo local o test automatizado pueden previsualizar OTP; staging/produccion nunca.
    const isLocalOrTest = ['development', 'test'].includes(config.nodeEnv);
    if (isLocalOrTest && process.env.EXPOSE_DEV_OTP !== 'false' && data.code) {
      responsePayload.code = data.code;
    }

    res.json(responsePayload);
  })
);

/**
 * POST /api/auth/verify-otp
 * Valida un codigo OTP de 6 digitos usando el hash almacenado y limite de intentos.
 */
authRouter.post(
  '/verify-otp',
  validateBody(['identifier', 'code'], (body) => {
    const cleanCode = String(body.code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return 'El codigo OTP debe ser de 6 digitos numericos.';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const rawId = String(req.body.identifier || '').trim();
    const cleanId = rawId.includes('@') ? rawId.toLowerCase() : normalizePhoneInput(rawId);
    const cleanCode = String(req.body.code).trim();

    const rpcRes = await query(
      `SELECT public.verify_ubii_otp($1, $2) AS result`,
      [cleanId, cleanCode]
    );
    const data = rpcRes.rows[0]?.result;

    if (!data || data.success === false || data.verified === false) {
      throw new AppError(data?.error || data?.message || 'Codigo de seguridad incorrecto.', 400);
    }

    res.json({
      success: true,
      verified: true,
      message: data.message || 'Identidad verificada exitosamente.',
    });
  })
);

/**
 * POST /api/auth/login
 * Resuelve cedula/telefono/correo de prestamista o prestatario del lado servidor
 * sin filtrar correos en respuestas publicas y autentica contra GoTrue.
 */
authRouter.post(
  '/login',
  validateBody(['identifier', 'password']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const rawId = String(req.body.identifier || '').trim();
    const password = String(req.body.password || '');

    let emailToUse: string | null = null;

    if (rawId.includes('@')) {
      emailToUse = rawId.toLowerCase();
    } else {
      const normPhone = normalizePhoneInput(rawId);
      const normCedula = normalizeCedulaInput(rawId);

      // Primero verificar si corresponde a personal activo, luego a prestatario.
      const staffLookup = await query(
        `SELECT LOWER(email) AS email
           FROM public.ubii_staff
          WHERE status = 'active'
            AND (
              public.normalize_ubii_cedula(cedula_number) = $1
              OR public.normalize_ubii_phone(phone) = $2
              OR UPPER(TRIM(cedula_type) || '-' || public.normalize_ubii_cedula(cedula_number)) = UPPER($3)
            )
          LIMIT 1`,
        [normCedula, normPhone, `${rawId.trim().charAt(0).toUpperCase()}-${normCedula}`]
      );

      if (staffLookup.rowCount && staffLookup.rows[0]?.email) {
        emailToUse = staffLookup.rows[0].email;
      } else {
        const profileLookup = await query(
          `SELECT LOWER(email) AS email
             FROM public.ubii_profiles
            WHERE public.normalize_ubii_cedula(cedula_number) = $1
               OR public.normalize_ubii_phone(phone) = $2
            LIMIT 1`,
          [normCedula, normPhone]
        );
        if (profileLookup.rowCount && profileLookup.rows[0]?.email) {
          emailToUse = profileLookup.rows[0].email;
        }
      }
    }

    if (!emailToUse) {
      throw new AppError('Credenciales invalidas o usuario no encontrado.', 401);
    }

    const session = await signInWithGoTruePassword(emailToUse, password);
    if (!session) {
      throw new AppError('Credenciales invalidas o usuario no encontrado.', 401);
    }

    const response: ApiResponse = {
      success: true,
      data: {
        session,
        user: session.user || null,
      },
    };
    res.json(response);
  })
);

/**
 * POST /api/auth/register
 * Crea la cuenta en GoTrue via Admin API (aunque GOTRUE_DISABLE_SIGNUP=true)
 * y ejecuta register_ubii_user consumiendo un OTP verificado reciente.
 */
authRouter.post(
  '/register',
  validateBody<Record<string, any>>(
    ['cedulaType', 'cedulaNumber', 'firstName', 'lastName', 'phone', 'email', 'password'],
    (body) => {
      if (!['V', 'E'].includes(String(body.cedulaType).toUpperCase())) {
        return 'Tipo de cedula invalido (use V o E).';
      }
      const password = String(body.password || '');
      if (password.length < 8) {
        return 'La contrasena debe tener al menos 8 caracteres.';
      }
      const income = body.monthlyIncome !== undefined ? Number(body.monthlyIncome) : 250;
      if (isNaN(income) || income <= 0 || income > 1000000) {
        return 'El ingreso mensual declarado debe ser mayor a 0 y menor o igual a 1,000,000 USD.';
      }
      return null;
    }
  ),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const cedulaType = String(req.body.cedulaType).toUpperCase();
    const cleanCedula = normalizeCedulaInput(req.body.cedulaNumber);
    const cleanPhone = normalizePhoneInput(req.body.phone);
    const cleanEmail = String(req.body.email).trim().toLowerCase();
    const firstName = String(req.body.firstName).trim();
    const lastName = String(req.body.lastName).trim();
    const password = String(req.body.password);
    const occupation = String(req.body.occupation || 'Independiente').trim() || 'Independiente';
    const monthlyIncome = req.body.monthlyIncome !== undefined ? Number(req.body.monthlyIncome) : 250.0;
    const birthDate = req.body.birthDate || null;
    const deviceFingerprint = req.body.deviceFingerprint ? String(req.body.deviceFingerprint) : null;
    const termsAccepted = req.body.termsAccepted === undefined ? true : Boolean(req.body.termsAccepted);

    if (cleanCedula.length < 6 || cleanCedula.length > 10) {
      throw new AppError('Cedula invalida. Debe contener entre 6 y 10 digitos numericos.', 400);
    }

    if (!/^(0412|0414|0424|0416|0426)\d{7}$/.test(cleanPhone)) {
      throw new AppError('Numero telefonico invalido. Use formato movil venezolano.', 400);
    }

    // Verificar OTP telefonico especifico antes de crear el usuario en GoTrue para evitar suplantacion por correo.
    const otpCheck = await query(
      `SELECT id
         FROM public.ubii_otp_verifications
        WHERE identifier = $1
          AND verified = TRUE
          AND consumed_at IS NULL
          AND created_at > NOW() - INTERVAL '30 minutes'
        LIMIT 1`,
      [cleanPhone]
    );
    if (otpCheck.rowCount === 0) {
      throw new AppError('Debes verificar el codigo OTP de tu telefono antes de completar el registro.', 403);
    }

    // Crear usuario en GoTrue via Admin API (service_role).
    const authUserId: string = await createGoTrueUser(cleanEmail, password, {
      full_name: `${firstName} ${lastName}`.trim(),
      phone: cleanPhone,
      cedula: `${cedulaType}-${cleanCedula}`,
    });
    let rpcResult: any;

    try {
      const rpcRes = await query(
        `SELECT public.register_ubii_user(
          $1::uuid, $2::varchar, $3::varchar, $4::varchar, $5::varchar,
          $6::varchar, $7::varchar, $8::varchar, $9::numeric, $10::date,
          $11::varchar, $12::varchar, $13::boolean
        ) AS result`,
        [
          authUserId,
          cedulaType,
          cleanCedula,
          firstName,
          lastName,
          cleanPhone,
          cleanEmail,
          occupation,
          monthlyIncome,
          birthDate,
          deviceFingerprint,
          req.ip || null,
          termsAccepted,
        ]
      );
      rpcResult = rpcRes.rows[0]?.result;
    } catch (err: any) {
      await deleteGoTrueUser(authUserId);
      const code = err?.code === '42501' ? 403 : 400;
      throw new AppError(err?.message || 'Error al registrar perfil de usuario.', code);
    }

    const session = await signInWithGoTruePassword(cleanEmail, password);

    if (cleanEmail) {
      emailService
        .sendWelcomeEmail(cleanEmail, `${firstName} ${lastName}`.trim(), Number(rpcResult?.creditLine?.total_limit || 50))
        .catch(() => {});
    }

    res.status(201).json({
      success: true,
      data: {
        ...rpcResult,
        session,
        requiresLogin: !session,
        user: session?.user || { id: authUserId, email: cleanEmail },
      },
      profile: rpcResult?.profile,
      creditLine: rpcResult?.creditLine,
      session,
      requiresLogin: !session,
      requestId: crypto.randomUUID(),
    });
  })
);
