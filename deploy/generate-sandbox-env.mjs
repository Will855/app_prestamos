#!/usr/bin/env node
/**
 * Genera el .env del sandbox con secretos aleatorios y las claves anon y
 * service_role de Supabase (JWT HS256 firmados con SUPABASE_JWT_SECRET).
 *
 *   node deploy/generate-sandbox-env.mjs
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SUPABASE_PUBLIC_URL = process.env.SB_SUPABASE_PUBLIC_URL || 'http://127.0.0.1:5434';
const APP_PUBLIC_URL = process.env.SB_APP_PUBLIC_URL || 'http://127.0.0.1:8081';
const ISSUER = `${SUPABASE_PUBLIC_URL}/auth/v1`;

const secret = crypto.randomBytes(48).toString('base64url');
const postgresPassword = crypto.randomBytes(24).toString('base64url');
const realtimeSecret = crypto.randomBytes(32).toString('base64url');

function signJwt(payload) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const data = `${b64(header)}.${b64(payload)}`;
  const signature = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${signature}`;
}

const now = Math.floor(Date.now() / 1000);
const exp = now + 60 * 60 * 24 * 365 * 10; // 10 años, como en Supabase local

const anonKey = signJwt({ iss: ISSUER, role: 'anon', iat: now, exp });
const serviceRoleKey = signJwt({ iss: ISSUER, role: 'service_role', iat: now, exp });

const env = `# =============================================================================
# UBII LENDING - ENTORNO SANDBOX (generado por generate-sandbox-env.mjs)
# =============================================================================
# NO SUBIR ESTE ARCHIVO A GIT (esta excluido por .gitignore).
# Regenerar con:  node deploy/generate-sandbox-env.mjs
# =============================================================================

# --- Postgres ---
POSTGRES_PASSWORD=${postgresPassword}

# --- Supabase Auth (GoTrue) ---
SUPABASE_JWT_SECRET=${secret}
SUPABASE_ANON_KEY=${anonKey}
SUPABASE_SERVICE_ROLE_KEY=${serviceRoleKey}
REALTIME_SECRET_KEY=${realtimeSecret}

# --- URLs publicas ---
# SUPABASE_PUBLIC_URL es la que VE el navegador (gateway). El issuer de los
# tokens de GoTrue se deriva de ella, asi que el backend valida contra la
# misma.
SUPABASE_PUBLIC_URL=${SUPABASE_PUBLIC_URL}
APP_PUBLIC_URL=${APP_PUBLIC_URL}

# --- Frappe / ERPNext (no se levanta en el sandbox) ---
FRAPPE_URL=http://frappe:8000
FRAPPE_API_KEY=
FRAPPE_API_SECRET=

# --- Correo ---
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_USER=
SMTP_PASS=
EMAIL_FROM="Ubii Lending <notificaciones@ubii.dev>"

# --- BCV ---
BCV_FALLBACK_RATE=45.85
`;

const target = path.join(__dirname, '.env.sandbox');
fs.writeFileSync(target, env, { mode: 0o600 });
console.log(`OK -> ${target}`);
console.log(`   SUPABASE_PUBLIC_URL = ${SUPABASE_PUBLIC_URL}`);
console.log(`   APP_PUBLIC_URL      = ${APP_PUBLIC_URL}`);
console.log(`   issuer de los JWT   = ${ISSUER}`);
