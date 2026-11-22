/**
 * Ubii Lending - Configuracion centralizada y resolucion de URLs.
 */

/**
 * Resuelve la URL base del backend Express (/api).
 * Prioridad:
 * 1. import.meta.env.VITE_BACKEND_API_URL si esta definido y no vacio.
 * 2. Si se accede desde localhost o 127.0.0.1 (desarrollo local directo), 'http://127.0.0.1:4000/api'.
 * 3. En cualquier otro caso (host real, produccion tras proxy, dispositivo en LAN): '/api'.
 */
export function resolveBackendUrl(): string {
  const envUrl = (import.meta.env.VITE_BACKEND_API_URL || '').trim();
  if (envUrl) {
    return envUrl;
  }

  if (typeof window !== 'undefined' && window.location?.hostname) {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://127.0.0.1:4000/api';
    }
  }

  return '/api';
}

/**
 * Resuelve la URL de Supabase (PostgREST + GoTrue).
 * Prioridad:
 * 1. import.meta.env.VITE_SUPABASE_URL si esta definido y no vacio.
 * 2. Si no, y solo en desarrollo (import.meta.env.DEV), 'http://127.0.0.1:54321' como ultimo recurso.
 * 3. Si no hay ninguna, cadena vacia ('').
 */
export function resolveSupabaseUrl(): string {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
  if (envUrl) {
    return envUrl;
  }

  if (import.meta.env.DEV) {
    return 'http://127.0.0.1:54321';
  }

  return '';
}

/**
 * Resuelve la clave anon de Supabase.
 * La clave anon es publica por diseno (protegida por RLS en la base de datos),
 * pero debe inyectarse en el build mediante VITE_SUPABASE_ANON_KEY.
 * Si no viene de import.meta.env, devuelve cadena vacia ('').
 */
export function resolveSupabaseAnonKey(): string {
  return (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
}
