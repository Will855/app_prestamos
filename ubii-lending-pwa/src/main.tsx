import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
// Tipografia auto-hospedada: la PWA debe funcionar sin red y sin CDN.
import '@fontsource-variable/public-sans/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './index.css';
import { registerServiceWorker, captureInstallPrompt } from './services/serviceWorker';
import { startSyncEngine } from './services/syncEngine';

// Monta la app primero: el service worker se registra DESPUES para no
// bloquear el primer pintado en dispositivos lentos.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Motor de sincronizacion offline: reintenta la cola cuando vuelve la red.
startSyncEngine();

// Service worker: habilita instalacion, shell offline y Background Sync.
registerServiceWorker().then((result) => {
  if (result.registered) {
    console.log('[ubii] Service worker registrado. La app ya es instalable.');
  } else if (result.error) {
    console.info('[ubii] Service worker no activo:', result.error);
  }
});

captureInstallPrompt();
