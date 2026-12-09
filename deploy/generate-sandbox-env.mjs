#!/usr/bin/env node
/**
 * Genera el .env del sandbox con secretos aleatorios y las claves anon y
 * service_role de Supabase (JWT HS256 firmados con SUPABASE_JWT_SECRET).
 *
 *   node deploy/generate-sandbox-env.mjs [fichero destino]
 *
 * Por defecto escribe deploy/.env.sandbox. Se puede elegir otro destino
 * (por ejemplo deploy/.env en la VM) como primer argumento o con
 * SB_ENV_FILE.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SUPABASE_PUBLIC_URL = process.env.SB_SUPABASE_PUBLIC_URL || 'http://127.0.0.1:5434';
const APP_PUBLIC_URL = process.env.SB_APP_PUBLIC_URL || 'http://127.0.0.1:8081';
const ISSUER = `${SUPABASE_PUBLIC_URL}/auth/v1`;

/**
 * URL publica del API Express.
 *
 * En local (host de loopback) el API se abre en su propio puerto 4000. En
 * un despliegue con dominio (p. ej. la VM de instabox) el nginx de la PWA
 * hace de proxy de /api: el origen publico es el MISMO que el de la PWA, y
 * poner un puerto distinto en la URL generaria un origen que no existe.
 */
function deriveApiUrl(appPublicUrl) {
  const u = new URL(appPublicUrl);
  const isLocal = ['127.0.0.1', 'localhost', '::1'].includes(u.hostname);
  if (isLocal) {
    u.port = '4000';
    return u.toString().replace(/\/$/, '');
  }
  return u.origin;
}

const APP_API_URL = process.env.SB_APP_API_URL || deriveApiUrl(APP_PUBLIC_URL);

/**
 * Interfaz de publicacion del API (:4000) y del gateway (:5434).
 *
 * En el sandbox local se quiere poder abrirlos desde la LAN (0.0.0.0); en
 * un despliegue con dominio (la VM de instabox) no: se quedan en 127.0.0.1.
 * Se puede forzar con SB_SANDBOX_BIND_IP.
 */
function deriveSandboxBindIp(appPublicUrl) {
  if (process.env.SB_SANDBOX_BIND_IP) return process.env.SB_SANDBOX_BIND_IP;
  const hostname = new URL(appPublicUrl).hostname;
  const isLocal = ['127.0.0.1', 'localhost', '::1'].includes(hostname);
  return isLocal ? '0.0.0.0' : '127.0.0.1';
}

const SANDBOX_BIND_IP = deriveSandboxBindIp(APP_PUBLIC_URL);

// Origenes que el navegador puede usar contra el gateway (CORS) y el API.
// Incluye siempre los de loopback para poder trabajar desde el propio host.
const ALLOWED_ORIGINS =
  process.env.SB_ALLOWED_ORIGINS ||
  [
    ...new Set([
      APP_PUBLIC_URL,
      APP_API_URL,
      'http://127.0.0.1:8081',
      'http://localhost:8081',
      'http://127.0.0.1:4000',
      'http://localhost:4000',
      'http://127.0.0.1:5173',
      'http://localhost:5173',
    ]),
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

const target = process.argv[2] || process.env.SB_ENV_FILE || path.join(__dirname, '.env.sandbox');
const existing = readExistingEnv(target);

// Con SB_NEW_SECRETS=1 se fuerza el giro completo de secretos (solo tiene
// sentido con una base de datos recien creada o vacia).
const recycle = process.env.SB_NEW_SECRETS !== '1'
  && Boolean(existing.SUPABASE_JWT_SECRET && existing.POSTGRES_PASSWORD && existing.REALTIME_SECRET_KEY);

const secret = recycle ? existing.SUPABASE_JWT_SECRET : crypto.randomBytes(48).toString('base64url');
const postgresPassword = recycle ? existing.POSTGRES_PASSWORD : crypto.randomBytes(24).toString('base64url');

// El secret de realtime es el SECRET_KEY_BASE de Phoenix, que exige al
// menos 64 bytes: con menos, el servicio responde 500 en / y el healthcheck
// lo marca como unhealthy. 48 bytes en base64url son 64 caracteres.
const realtimeSecret =
  recycle && existing.REALTIME_SECRET_KEY && existing.REALTIME_SECRET_KEY.length >= 64
    ? existing.REALTIME_SECRET_KEY
    : crypto.randomBytes(48).toString('base64url');

// Las claves anon y service_role se RECICLAN tambien cuando el secret de
// JWT no cambia. Firmarlas de nuevo dariya una clave distinta (el payload
// lleva iat/exp), y entonces el bundle de la PWA (construido con la clave
// vieja) dejaria de validar contra el GoTrue actual. Con SB_NEW_SECRETS=1
// se fuerzan claves nuevas y hay que reconstruir la PWA.
const reuseKeys =
  recycle &&
  Boolean(existing.SUPABASE_ANON_KEY) &&
  Boolean(existing.SUPABASE_SERVICE_ROLE_KEY);

function signJwt(payload) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const data = `${b64(header)}.${b64(payload)}`;
  const signature = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${signature}`;
}

const now = Math.floor(Date.now() / 1000);
const exp = now + 60 * 60 * 24 * 365 * 10; // 10 años, como en Supabase local

const anonKey = reuseKeys
  ? existing.SUPABASE_ANON_KEY
  : signJwt({ iss: ISSUER, role: 'anon', iat: now, exp });
const serviceRoleKey = reuseKeys
  ? existing.SUPABASE_SERVICE_ROLE_KEY
  : signJwt({ iss: ISSUER, role: 'service_role', iat: now, exp });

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

# --- Interfaz de publicacion de puertos (docker-compose.sandbox.yml) ---
# PWA (:8081). Es el puerto que publica el proxy de instabox en la VM.
PWA_BIND_IP=0.0.0.0
# API Express (:4000) y gateway (:5434).
#   0.0.0.0  = accesibles desde la LAN (sandbox local)
#   127.0.0.1 = solo desde la maquina (despliegues con dominio)
SANDBOX_BIND_IP=${SANDBOX_BIND_IP}

# --- Modo de ejecucion ---
# En produccion el OTP NUNCA se devuelve en la respuesta de /api/auth/send-otp.
NODE_ENV=production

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

# --- Pasarela de pagos Binance Pay (USDT/USDC) ---
# Sin credenciales el modulo /api/binance responde 503 explicito y no simula
# el cobro. Los demas metodos de cobro no dependen de esto.
BINANCE_PAY_ENABLED=false
BINANCE_PAY_API_KEY=
BINANCE_PAY_SECRET_KEY=
BINANCE_PAY_MERCHANT_ID=
BINANCE_PAY_RETURN_URL=

# --- Integraciones servidor-a-servidor (webhooks, jobs) ---
# Vacia: los endpoints de personal exigen un JWT de Supabase valido.
STAFF_API_KEY=

# --- BCV ---
BCV_FALLBACK_RATE=45.85
`;

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, env, { mode: 0o600 });
// writeFileSync solo aplica el modo al CREAR el fichero: si ya existia, el
// permiso se queda como estaba. Se fuerza 600 siempre (contiene secretos).
fs.chmodSync(target, 0o600);
console.log(`OK -> ${target}`);
console.log(recycle
  ? '   secretos: RECICLADOS del fichero de entorno existente (base de datos preservada)'
  : '   secretos: NUEVOS (base de datos vacia)');
console.log(`   claves anon/service_role: ${reuseKeys ? 'RECICLADAS' : 'NUEVAS'}`);
if (reuseKeys) {
  console.log('   (para rotar las claves: SB_NEW_SECRETS=1 y reconstruir la PWA)');
}
console.log(`   SUPABASE_PUBLIC_URL = ${SUPABASE_PUBLIC_URL}`);
console.log(`   APP_PUBLIC_URL      = ${APP_PUBLIC_URL}`);
console.log(`   issuer de los JWT   = ${ISSUER}`);
