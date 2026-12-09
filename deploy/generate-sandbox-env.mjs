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

// URL publica del API Express. Se deriva de la de la PWA cambiando el
// puerto, de modo que ambos extremos publicos quedan en el mismo host.
const APP_API_URL = process.env.SB_APP_API_URL
  || `${new URL(APP_PUBLIC_URL).protocol}//${new URL(APP_PUBLIC_URL).hostname}:4000`;

// Origenes que el navegador puede usar contra el gateway (CORS) y el API.
// Incluye siempre los de loopback para poder trabajar desde el propio host.
const ALLOWED_ORIGINS = process.env.SB_ALLOWED_ORIGINS || [
  APP_PUBLIC_URL,
  APP_API_URL,
  'http://127.0.0.1:8081',
  'http://localhost:8081',
  'http://127.0.0.1:4000',
  'http://localhost:4000',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
].join(',');

/**
 * Lee los valores simples de un .env existente (KEY=VALUE, una por linea).
 * Se usa para RECICLAR los secretos cuando el sandbox ya tiene una base de
 * datos viva: cambiar las URLs publicas (por ejemplo, de loopback a la IP de
 * la LAN) obliga a volver a firmar las claves anon/service_role, pero no
 * debe invalidar la password de Postgres ni el secret de JWT, porque eso
 * dejaria el sandbox sin acceso a su propia base de datos.
 */
function readExistingEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

const target = path.join(__dirname, '.env.sandbox');
const existing = readExistingEnv(target);

// Con SB_NEW_SECRETS=1 se fuerza el giro completo de secretos (solo tiene
// sentido con una base de datos recien creada o vacia).
const recycle = process.env.SB_NEW_SECRETS !== '1'
  && Boolean(existing.SUPABASE_JWT_SECRET && existing.POSTGRES_PASSWORD && existing.REALTIME_SECRET_KEY);

const secret = recycle ? existing.SUPABASE_JWT_SECRET : crypto.randomBytes(48).toString('base64url');
const postgresPassword = recycle ? existing.POSTGRES_PASSWORD : crypto.randomBytes(24).toString('base64url');
const realtimeSecret = recycle ? existing.REALTIME_SECRET_KEY : crypto.randomBytes(32).toString('base64url');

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
APP_API_URL=${APP_API_URL}

# --- CORS ---
# Origenes permitidos para el gateway (Supabase) y el API Express.
ALLOWED_ORIGINS=${ALLOWED_ORIGINS}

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

fs.writeFileSync(target, env, { mode: 0o600 });
console.log(`OK -> ${target}`);
console.log(recycle
  ? '   secretos: RECICLADOS del .env.sandbox existente (base de datos preservada)'
  : '   secretos: NUEVOS (base de datos vacia)');
console.log(`   SUPABASE_PUBLIC_URL = ${SUPABASE_PUBLIC_URL}`);
console.log(`   APP_PUBLIC_URL      = ${APP_PUBLIC_URL}`);
console.log(`   issuer de los JWT   = ${ISSUER}`);
