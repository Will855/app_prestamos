#!/usr/bin/env node
/**
 * =============================================================================
 * UBII LENDING - GATEWAY DE SANDBOX (sin dependencias)
 * =============================================================================
 * Replica el papel del kong de Supabase: un unico origen para el navegador
 * que reparte entre GoTrue (auth) y PostgREST (RPC).
 *
 *   /auth/v1/*  ->  GoTrue    (quita el prefijo: /token, /signup, /user...)
 *   /rest/v1/*  ->  PostgREST (quita el prefijo: /rpc/mi_rpc, /mi_tabla)
 *
 * Por que un script y no kong: kong exige una configuracion declarativa
 *版本的 fragile y su imagen no esta disponible en este entorno. Este proxy
 * son 120 lineas de Node sin dependencias, que es lo que hace falta.
 *
 * Uso:
 *   node deploy/sandbox-gateway.mjs
 *
 * Variables (con valores por defecto pensados para el sandbox):
 *   GATEWAY_HOST=0.0.0.0     interfaz de escucha (0.0.0.0 = accesible desde la LAN)
 *   GATEWAY_PORT=5434        puerto de escucha
 *   GOTRUE_URL=http://127.0.0.1:5435
 *   POSTGREST_URL=http://127.0.0.1:3001
 *   ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173
 * =============================================================================
 */
import http from 'http';

const HOST = process.env.GATEWAY_HOST || '0.0.0.0';
const PORT = parseInt(process.env.GATEWAY_PORT || '5434', 10);
const GOTRUE_URL = process.env.GOTRUE_URL || 'http://127.0.0.1:5435';
const POSTGREST_URL = process.env.POSTGREST_URL || 'http://127.0.0.1:3001';
const STORAGE_URL = process.env.STORAGE_URL || 'http://127.0.0.1:5437';

const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ||
    'http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8081,http://localhost:8081,http://192.168.0.60:8081,http://192.168.0.60:4000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

const CORS_HEADERS = [
  'authorization',
  'apikey',
  'content-type',
  'x-client-info',
  'x-supabase-api-version',
  'prefer',
  'accept-profile',
  'content-profile',
  'accept',
  'x-upsert',
].join(', ');

function corsHeaders(req) {
  const origin = req.headers.origin;
  const allowed = origin && ALLOWED_ORIGINS.has(origin) ? origin : '';
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': CORS_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': 'x-total-count, content-range, x-sb-*',
  };
}

/**
 * Reenvia la peticion a un destino, quitando el prefijo del path.
 */
function forward(req, res, baseUrl, stripPrefix) {
  const url = new URL(req.url, baseUrl);
  const target = new URL(baseUrl);

  const stripped = url.pathname.slice(stripPrefix.length) || '/';
  target.pathname = stripped;
  target.search = url.search;

  const headers = { ...req.headers, host: target.host };
  delete headers['content-length'];

  const proxyReq = http.request(
    {
      hostname: target.hostname,
      port: target.port || 80,
      method: req.method,
      path: target.pathname + target.search,
      headers,
    },
    (proxyRes) => {
      const outHeaders = { ...proxyRes.headers };
      for (const key of Object.keys(outHeaders)) {
        if (key.toLowerCase().startsWith('access-control-')) {
          delete outHeaders[key];
        }
      }
      for (const [k, v] of Object.entries(corsHeaders(req))) {
        if (v) outHeaders[k] = v;
      }
      res.writeHead(proxyRes.statusCode || 502, outHeaders);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    console.error(`[gateway] error hacia ${target}: ${err.message}`);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json', ...corsHeaders(req) });
      res.end(JSON.stringify({ message: `Gateway error: ${err.message}` }));
    }
  });

  req.pipe(proxyReq);
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'UP', service: 'ubii-sandbox-gateway' }));
    return;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return;
  }

  if (req.url.startsWith('/auth/v1/') || req.url === '/auth/v1') {
    forward(req, res, GOTRUE_URL, '/auth/v1');
    return;
  }

  if (req.url.startsWith('/rest/v1/') || req.url === '/rest/v1') {
    forward(req, res, POSTGREST_URL, '/rest/v1');
    return;
  }

  if (req.url.startsWith('/storage/v1/') || req.url === '/storage/v1') {
    forward(req, res, STORAGE_URL, '/storage/v1');
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json', ...corsHeaders(req) });
  res.end(JSON.stringify({ message: `Gateway: ruta no soportada ${req.url}` }));
});

server.listen(PORT, HOST, () => {
  console.log(`[gateway] escuchando en http://${HOST}:${PORT}`);
  console.log(`[gateway]   /auth/v1/*    -> ${GOTRUE_URL}`);
  console.log(`[gateway]   /rest/v1/*    -> ${POSTGREST_URL}`);
  console.log(`[gateway]   /storage/v1/* -> ${STORAGE_URL}`);
  console.log(`[gateway]   origenes permitidos: ${[...ALLOWED_ORIGINS].join(', ')}`);
});
