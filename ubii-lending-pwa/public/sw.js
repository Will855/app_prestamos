/**
 * Ubii Lending - Service Worker
 *
 * Sin esto la app no es una PWA: no se puede instalar, no hay shell
 * offline y cada recarga en zonas sin senal muestra una pantalla en blanco.
 *
 * Estrategia:
 *   - App shell (index.html, assets): cache-first con revalidacion en
 *     segundo plano. Es lo que hace que la app abra al instante.
 *   - Navegacion: network-first con fallback al shell cacheado. Prioriza
 *     contenido fresco, pero nunca deja al usuario sin pantalla.
 *   - API GET: network-first con fallback a cache. Los datos del prestamista
 *     (cartera, morosidad) se muestran offline aunque sean del ultimo fetch.
 *   - API POST/PATCH: NUNCA se cachean. Van al backend; si falla, la cola
 *     local (Dexie) los retiene. Cachear escrituras romperia la idempotencia.
 */

const VERSION = 'ubii-v1';
const SHELL_CACHE = `${VERSION}-shell`;
const DATA_CACHE = `${VERSION}-data`;

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/logo.svg',
];

/**
 * Rutas de API que NO dependen de la sesion y pueden cachearse.
 *
 * Todo lo demas (cartera, pagos, notificaciones, cuentas bancarias, datos
 * del personal) depende del token: cachearlo por URL filtraria datos de un
 * usuario a otro en el mismo dispositivo.
 */
const RUTAS_PUBLICAS = [
  '/api/bcv/rate',
  '/api/bcv/calculate-igtf',
];

// ---------------------------------------------------------------- install
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch((err) => {
        console.warn('[sw] No se pudo precachear el shell:', err);
      })
  );
});

// ---------------------------------------------------------------- activate
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !key.startsWith(VERSION))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// ---------------------------------------------------------------- fetch
self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Solo gestionamos el mismo origen: las APIs y CDNs externos pasanstraight.
  if (url.origin !== self.location.origin) {
    return;
  }

  // --- Navegacion: network-first con fallback al shell
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .match('/index.html')
            .then((cached) => cached || new Response('Sin conexion', { status: 503 }))
        )
    );
    return;
  }

  // --- API de datos: network-first con fallback a cache
  //
  // (B5) SEGURIDAD: NO se cachean las respuestas que dependen del token.
  //
  // Antes la clave de cache era la URL. Como el backend no envia
  // `Vary: Authorization`, el navegador reutilizaba la respuesta cacheada
  // de un usuario para el siguiente que abria la app en el mismo
  // dispositivo: nombre, saldo y cartera ajenos.
  //
  // La regla ahora es:
  //   - Rutas PUBLICAS (sin sesion): se cachean. El service worker decide
  //     con la lista de RUTAS_PUBLICAS, no con la presencia del token.
  //   - Rutas PRIVADAS: NUNCA se cachean. Sin conexion, el PWA lee de
  //     IndexedDB (Dexie), que si tiene la cache por usuario.
  if (url.pathname.startsWith('/rest/v1/') || url.pathname.startsWith('/auth/v1/')) {
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    const isPublic = RUTAS_PUBLICAS.some((r) => url.pathname.startsWith(r));

    if (!isPublic) {
      // Sin cache. Si no hay red, la PWA usa su store local (Dexie).
      event.respondWith(
        fetch(request).catch(() =>
          new Response(
            JSON.stringify({
              success: false,
              error: 'Sin conexion. Los datos se muestran desde la cache local del dispositivo.',
              offline: true,
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          )
        )
      );
      return;
    }

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(DATA_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || Response.error())
        )
    );
    return;
  }

  // --- Assets del build: cache-first (los nombres tienen hash)
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;

      return fetch(request)
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html'));
    })
  );
});

// ---------------------------------------------------------------- sync
// Background Sync: el navegador reintenta la cola cuando vuelve la red,
// aunque la PWA este cerrada.
self.addEventListener('sync', (event) => {
  if (event.tag === 'ubii-sync-queue') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: 'FLUSH_QUEUE' }));
      })
    );
  }
});

// ---------------------------------------------------------------- messages
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
