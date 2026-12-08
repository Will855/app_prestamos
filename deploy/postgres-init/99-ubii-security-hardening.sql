-- ============================================================================
-- UBII LENDING - SCRIPT DE HARDENING DE SEGURIDAD Y BASE DE DATOS
-- Archivo: deploy/postgres-init/99-ubii-security-hardening.sql
-- ============================================================================
-- Aplica el blindaje integral de base de datos derivado de la auditoria tecnica:
--   1. Storage: inicializacion de schema storage, bucket privado kyc-documents
--      y politicas RLS restrictivas para carga y lectura de documentos KYC.
--   2. Prevencion de bypass RLS via TRUNCATE: revocacion total de TRUNCATE.
--   3. FORCE ROW LEVEL SECURITY: forzado de politicas RLS incluso para dueno.
--   4. Blindaje RPC update_bcv_rate: bloqueo de ejecucion no autenticada/anonima.
--   5. Blindaje RPC mark_notifications_read: resolucion de IDOR validando auth.uid().
--   6. Eliminacion de clausulas permisivas 'OR auth.uid() IS NULL' en RLS.
--   7. Proteccion contra Search Path Hijacking en funciones SECURITY DEFINER.
--   8. Revocacion de privilegios de mutacion anonima en tablas de sistema y sesiones.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SERVICIO DE ALMACENAMIENTO DE OBJETOS (SUPABASE STORAGE API)
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS storage;

-- Registrar bucket privado para recaudos KYC con limites estrictos
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'kyc-documents',
    'kyc-documents',
    false,
    5242880, -- 5 MB maximo
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- 1.1 Politica de lectura de buckets: metadata publica de nombres para clientes
DROP POLICY IF EXISTS "Allow authenticated and anon read storage buckets" ON storage.buckets;
CREATE POLICY "Allow authenticated and anon read storage buckets"
    ON storage.buckets FOR SELECT
    TO anon, authenticated
    USING (true);

-- 1.2 Subida de recaudos: prestatario autenticado solo en su subdirectorio (auth.uid())
DROP POLICY IF EXISTS "Borrowers can upload own KYC documents" ON storage.objects;
CREATE POLICY "Borrowers can upload own KYC documents"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'kyc-documents'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- 1.3 Lectura de recaudos: dueno del documento o personal staff activo de mesa de control
DROP POLICY IF EXISTS "Staff and owners can read KYC documents" ON storage.objects;
CREATE POLICY "Staff and owners can read KYC documents"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
        bucket_id = 'kyc-documents'
        AND (
            (storage.foldername(name))[1] = auth.uid()::text
            OR EXISTS (
                SELECT 1 FROM public.ubii_staff s
                WHERE s.auth_user_id = auth.uid() AND s.status = 'active'
            )
        )
    );

-- 1.4 Eliminacion: restringida exclusivamente a service_role (backend)
DROP POLICY IF EXISTS "Only service role deletes KYC documents" ON storage.objects;
CREATE POLICY "Only service role deletes KYC documents"
    ON storage.objects FOR DELETE
    TO service_role
    USING (bucket_id = 'kyc-documents');


-- ----------------------------------------------------------------------------
-- 2. REVOCACION DE TRUNCATE (BYPASS DE POLITICAS RLS)
-- ----------------------------------------------------------------------------
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 3. FORCE ROW LEVEL SECURITY (BLINDAJE DE PROPIETARIO Y VISTAS)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    t text;
    tables text[] := ARRAY[
        'ubii_profiles',
        'ubii_credit_lines',
        'ubii_loans',
        'ubii_installments',
        'ubii_payments',
        'ubii_transactions',
        'ubii_transfers',
        'ubii_payment_requests',
        'ubii_bank_accounts',
        'ubii_kyc_verifications',
        'ubii_audit_logs',
        'ubii_notifications',
        'ubii_lending_rules',
        'ubii_staff',
        'ubii_staff_sessions',
        'ubii_binance_orders',
        'ubii_binance_nonces'
    ];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
            EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', t);
        END IF;
    END LOOP;
END $$;


-- ----------------------------------------------------------------------------
-- 4. NEUTRALIZACION DE VULNERABILIDAD EN RPC update_bcv_rate
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_bcv_rate(
    p_rate numeric,
    p_admin_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_old_rate NUMERIC;
    v_old_val JSONB;
    v_new_val JSONB;
BEGIN
    -- Bloquear invocacion desde clientes anonimos o autenticados de PostgREST
    IF current_user IN ('anon', 'authenticated')
       OR COALESCE(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Acceso denegado: solo el servicio autorizado puede actualizar la tasa BCV.'
            USING ERRCODE = '42501';
    END IF;

    IF p_rate IS NULL OR p_rate <= 0 THEN
        RAISE EXCEPTION 'La tasa BCV debe ser un valor positivo mayor a 0.';
    END IF;

    SELECT value, (value->>'rate')::numeric INTO v_old_val, v_old_rate
    FROM public.ubii_system_settings
    WHERE key = 'bcv_rate';

    v_new_val := jsonb_build_object(
        'rate', p_rate,
        'currency', 'VES/USD',
        'last_sync', NOW()
    );

    UPDATE public.ubii_system_settings
    SET value = v_new_val,
        updated_at = NOW(),
        updated_by = p_admin_id
    WHERE key = 'bcv_rate';

    PERFORM public.log_ubii_audit(
        'UPDATE_BCV_RATE',
        'finance',
        p_admin_id,
        NULL,
        'ubii_system_settings',
        NULL,
        v_old_val,
        v_new_val,
        jsonb_build_object('old_rate', v_old_rate, 'new_rate', p_rate)
    );

    RETURN jsonb_build_object(
        'success', true,
        'old_rate', v_old_rate,
        'new_rate', p_rate,
        'updated_at', NOW()
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.update_bcv_rate(numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_bcv_rate(numeric, uuid) TO service_role, postgres;


-- ----------------------------------------------------------------------------
-- 5. RESOLUCION DE IDOR EN RPC mark_notifications_read
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_notifications_read(
    p_profile_id uuid,
    p_notification_ids uuid[] DEFAULT NULL::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_affected INT;
    v_caller UUID;
BEGIN
    v_caller := public.ubii_caller_id();

    -- Si la llamada proviene de PostgREST, verificar propiedad estricta del perfil
    IF current_user IN ('anon', 'authenticated')
       OR COALESCE(auth.role(), '') IN ('anon', 'authenticated') THEN
        IF v_caller IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.ubii_profiles
            WHERE id = p_profile_id AND auth_user_id = v_caller
        ) THEN
            RAISE EXCEPTION 'Acceso denegado: no puede modificar notificaciones de otro usuario.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF p_notification_ids IS NULL OR array_length(p_notification_ids, 1) IS NULL THEN
        UPDATE public.ubii_notifications
        SET is_read = true
        WHERE profile_id = p_profile_id AND is_read = false;
        GET DIAGNOSTICS v_affected = ROW_COUNT;
    ELSE
        UPDATE public.ubii_notifications
        SET is_read = true
        WHERE profile_id = p_profile_id AND id = ANY(p_notification_ids);
        GET DIAGNOSTICS v_affected = ROW_COUNT;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'markedCount', v_affected
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_notifications_read(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_read(uuid, uuid[]) TO authenticated, service_role, postgres;


-- ----------------------------------------------------------------------------
-- 6. ERRADICACION DE 'OR auth.uid() IS NULL' Y RESTRICCION DE MUTACIONES ANONIMAS
-- ----------------------------------------------------------------------------
-- 6.1 ubii_payment_requests: lectura exclusiva por involucrados y cero creacion anonima
DROP POLICY IF EXISTS "Users can create own payment requests" ON public.ubii_payment_requests;
DROP POLICY IF EXISTS "Users can view payment requests" ON public.ubii_payment_requests;
DROP POLICY IF EXISTS "Borrower can view own payment requests" ON public.ubii_payment_requests;
REVOKE ALL ON TABLE public.ubii_payment_requests FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.ubii_payment_requests FROM authenticated;
GRANT SELECT ON TABLE public.ubii_payment_requests TO authenticated;

CREATE POLICY "Borrower can view own payment requests"
    ON public.ubii_payment_requests
    FOR SELECT
    TO authenticated
    USING (
        profile_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
        OR payer_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
    );

-- 6.2 ubii_transfers: lectura exclusiva por emisor o receptor
DROP POLICY IF EXISTS "Users can view transfers where sender or recipient" ON public.ubii_transfers;
DROP POLICY IF EXISTS "Borrower can view own transfers" ON public.ubii_transfers;
REVOKE ALL ON TABLE public.ubii_transfers FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.ubii_transfers FROM authenticated;
GRANT SELECT ON TABLE public.ubii_transfers TO authenticated;

CREATE POLICY "Borrower can view own transfers"
    ON public.ubii_transfers
    FOR SELECT
    TO authenticated
    USING (
        sender_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
        OR recipient_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
    );

-- 6.3 ubii_system_settings y ubii_staff_sessions: solo lectura controlada o service_role
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.ubii_system_settings FROM anon, authenticated, PUBLIC;
REVOKE ALL ON TABLE public.ubii_staff_sessions FROM anon, authenticated, PUBLIC;
GRANT ALL ON TABLE public.ubii_staff_sessions TO service_role, postgres;


-- ----------------------------------------------------------------------------
-- 7. SEARCH PATH HIJACKING MITIGATION EN FUNCIONES PRIVILEGIADAS
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.prosecdef = true
    LOOP
        EXECUTE format('ALTER FUNCTION public.%I(%s) SET search_path = public, pg_temp;', r.proname, r.args);
    END LOOP;
END $$;

COMMIT;
