import { createClient } from '@supabase/supabase-js';
import { resolveSupabaseUrl, resolveSupabaseAnonKey } from './config';

/**
 * La clave anon de Supabase es publica por diseno (protegida por RLS),
 * pero debe inyectarse en el build mediante VITE_SUPABASE_ANON_KEY.
 */
const configuredUrl = resolveSupabaseUrl();
const configuredAnonKey = resolveSupabaseAnonKey();

/**
 * createClient() lanza una excepcion si la URL o la key estan vacios.
 * Dado que `supabase` se exporta como singleton constante y es importado estaticamente
 * en multiples componentes y servicios, no podemos invocar createClient con valores vacios.
 *
 * Si no hay configuracion real, usamos un placeholder valido sintacticamente pero no funcional
 * (http://127.0.0.1:54321 + JWT demo) para permitir la inicializacion sin que el cliente crashee,
 * dejando que isSupabaseConfigured() reporte el estado real de la configuracion.
 */
const DUMMY_FALLBACK_URL = 'http://127.0.0.1:54321';
const DUMMY_FALLBACK_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

export const supabase = createClient(
  configuredUrl || DUMMY_FALLBACK_URL,
  configuredAnonKey || DUMMY_FALLBACK_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);

export const isSupabaseConfigured = (): boolean => {
  return Boolean(configuredUrl && configuredAnonKey);
};
