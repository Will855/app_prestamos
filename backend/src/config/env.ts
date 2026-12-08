import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  // En produccion, sin CORS_ORIGIN explicito se bloquean origenes cruzados (fail-closed).
  corsOrigin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
    : (process.env.NODE_ENV === 'production' ? [] : '*'),
  appPublicUrl: (process.env.APP_PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  supabase: {
    url: process.env.SUPABASE_URL || 'http://127.0.0.1:54321',
    // URL publica de la API de Supabase (la que ve el navegador).
    //
    // Es distinta de `url`: dentro de la red de Docker el backend habla con
    // `http://gotrue:9999`, pero el token que emite GoTrue lleva el issuer
    // de la URL publica. Validar el issuer contra `url` rechazaba TODOS los
    // tokens en produccion.
    publicUrl: process.env.SUPABASE_PUBLIC_URL || process.env.SUPABASE_URL || 'http://127.0.0.1:54321',
    storageUrl: process.env.SUPABASE_STORAGE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    // Secret de firma JWT de GoTrue. Permite validar el access token del PWA
    // de forma local (HS256) sin depender de una llamada de red al Auth server.
    jwtSecret: process.env.SUPABASE_JWT_SECRET || '',
  },
  staff: {
    // Clave propia del API para integraciones servidor-a-servidor (webhooks, jobs).
    // Si esta vacia, los endpoints de personal exigen un JWT de Supabase valido.
    apiKey: process.env.STAFF_API_KEY || '',
  },
  smtp: {
    host: process.env.SMTP_HOST || '172.20.0.7',
    port: parseInt(process.env.SMTP_PORT || '1025', 10),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.EMAIL_FROM || 'Ubii Lending <notificaciones@ubii.dev>',
  },
  binance: {
    apiKey: process.env.BINANCE_PAY_API_KEY || '',
    secretKey: process.env.BINANCE_PAY_SECRET_KEY || '',
    merchantId: process.env.BINANCE_PAY_MERCHANT_ID || '',
    // La pasarela solo se activa de forma explicita: sin credenciales
    // validas el modulo responde 503 en vez de simular un cobro.
    enabled: (process.env.BINANCE_PAY_ENABLED || 'false').toLowerCase() === 'true',
    // URL a la que Binance devuelve al usuario tras el pago.
    returnUrl: process.env.BINANCE_PAY_RETURN_URL || '',
  },
  bcv: {
    fallbackRate: parseFloat(process.env.BCV_FALLBACK_RATE || '45.85'),
    cacheTtlSeconds: parseInt(process.env.BCV_CACHE_TTL_SECONDS || '3600', 10),
  },
  frappe: {
    url: process.env.FRAPPE_URL || 'http://localhost:8000',
    apiKey: process.env.FRAPPE_API_KEY || '',
    apiSecret: process.env.FRAPPE_API_SECRET || '',
  },
};
