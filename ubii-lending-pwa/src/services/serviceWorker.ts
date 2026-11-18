/**
 * Ubii Lending - Registro e instalacion del Service Worker
 *
 * Debe llamarse una vez, desde main.tsx, DESPUES de montar React: registrar
 * el SW durante el render bloquea el primer pintado en dispositivos lentos.
 */
import { flushQueue } from './syncEngine';

export interface ServiceWorkerRegistrationResult {
  registered: boolean;
  error?: string;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistrationResult> {
  if (!('serviceWorker' in navigator)) {
    return { registered: false, error: 'Service Worker no soportado en este navegador.' };
  }

  // Solo en produccion o cuando se fuerza por variable de entorno.
  const forced = import.meta.env.VITE_FORCE_SW === 'true';
  if (!import.meta.env.PROD && !forced) {
    return { registered: false, error: 'Desactivado en desarrollo.' };
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });

    // El service worker nuevo toma el control de inmediato.
    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;

      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          installing.postMessage({ type: 'SKIP_WAITING' });
        }
      });
    });

    // Background Sync: el navegador reintenta la cola al recuperar la red.
    if ('sync' in registration) {
      try {
        await (registration as any).sync.register('ubii-sync-queue');
      } catch {
        /* Background Sync no disponible: el motor periodico lo cubre */
      }
    }

    // El SW pide que se vacie la cola cuando vuelve la red.
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'FLUSH_QUEUE') {
        void flushQueue();
      }
    });

    return { registered: true };
  } catch (err: any) {
    console.warn('[sw] Error al registrar el service worker:', err);
    return { registered: false, error: err?.message || 'Error desconocido.' };
  }
}

/**
 * Permite al usuario instalar la app. Devuelve true si se lanza el prompt.
 */
export async function promptInstall(): Promise<boolean> {
  if (!('beforeinstallprompt' in window)) return false;

  const event = await (window as any).__ubiiInstallPrompt;
  if (!event) return false;

  event.prompt();
  const { outcome } = await event.userChoice;
  (window as any).__ubiiInstallPrompt = null;
  return outcome === 'accepted';
}

/**
 * Captura el evento de instalacion para poder ofrecer el boton "Instalar".
 */
export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e: any) => {
    e.preventDefault();
    (window as any).__ubiiInstallPrompt = e;
  });
}
