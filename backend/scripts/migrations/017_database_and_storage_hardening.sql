-- ============================================================================
-- UBII LENDING - MIGRACION 017: AUDITORIA FINAL, RLS STORAGE Y HARDENING BD
-- Fecha: 2026-11-28
-- ----------------------------------------------------------------------------
-- Resuelve las vulnerabilidades detectadas por la auditoria de los 3 ingenieros:
--   1. Crea indice B-Tree en public.ubii_profiles(auth_user_id) para evitar
--      Sequential Scans masivos y prevenir saturacion / crash de conexiones.
--   2. Agrega politica SELECT en storage.buckets para roles anon y authenticated,
--      permitiendo la resolucion normal de buckets en Supabase Storage API.
--   3. Revoca INSERT, UPDATE, DELETE en public.ubii_bank_accounts para
--      authenticated (evita bypass de validaciones KYC y auditoria).
--   4. Revoca INSERT, UPDATE, DELETE en public.ubii_notifications y
--      public.ubii_transactions para authenticated.
--   5. Elimina politica permisiva de UPDATE en public.ubii_notifications
--      (las lecturas se actualizan exclusivamente via mark_notifications_read).
--   6. Revoca acceso a v_ubii_staff_directory de authenticated y anon para
--      evitar enumeracion de personal y spear-phishing.
--   7. Cierra ALTER DEFAULT PRIVILEGES en schema public para no otorgar
--      escritura a authenticated en futuras migraciones.
--   8. Configura idle_in_transaction_session_timeout en rol postgres para
--      prevenir bloqueos transaccionales huerfanos.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. PREVENCION DE CRASH: INDICE EN ubii_profiles(auth_user_id)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_ubii_profiles_auth_user_id
    ON public.ubii_profiles(auth_user_id);

-- ----------------------------------------------------------------------------
-- 2. SALUD DE BUCKETS: POLITICAS EN storage.buckets
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NOT NULL THEN
        DROP POLICY IF EXISTS "Allow authenticated and anon read storage buckets" ON storage.buckets;
        CREATE POLICY "Allow authenticated and anon read storage buckets"
            ON storage.buckets
            FOR SELECT
            TO anon, authenticated
            USING (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. REVOCAR PRIVILEGIOS DE ESCRITURA EN TABLAS SENSIBLES
-- ----------------------------------------------------------------------------
-- Cuentas bancarias: modificacion exclusiva via backend Express o RPCs
REVOKE INSERT, UPDATE, DELETE ON public.ubii_bank_accounts FROM authenticated;

-- Notificaciones y transacciones: modificacion exclusiva via backend / RPCs
REVOKE INSERT, UPDATE, DELETE ON public.ubii_notifications FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_transactions FROM authenticated;

-- Eliminar politica UPDATE directa en ubii_notifications (se usa mark_notifications_read)
DROP POLICY IF EXISTS "Borrower can update read status of own notifications" ON public.ubii_notifications;
DROP POLICY IF EXISTS "Users can update read status of own notifications" ON public.ubii_notifications;

-- Directorio de personal: revocar a clientes para evitar enumeracion de empleados
REVOKE ALL ON public.v_ubii_staff_directory FROM anon, authenticated;
GRANT SELECT ON public.v_ubii_staff_directory TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 4. PRIVILEGIOS POR DEFECTO ESTRICTOS EN PUBLIC
-- ----------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLES FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. TIMEOUT CONTRA CRASH POR TRANSACCIONES HUERFANAS EN POSTGRES
-- ----------------------------------------------------------------------------
ALTER ROLE postgres SET idle_in_transaction_session_timeout = '60s';

COMMIT;
