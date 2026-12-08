-- ============================================================================
-- UBII LENDING - MIGRACION: ENDURECIMIENTO INTEGRAL DE SEGURIDAD Y RLS (2a PARTE)
-- Version: 020_comprehensive_security_and_rls_hardening_v2
--
-- Fusion Will855/ramiro -> main: en la rama Will855/ramiro este fichero se llamaba
-- 015_comprehensive_security_and_rls_hardening, el mismo nombre que la 015 de main
-- pero con contenido distinto. El runner registra cada migracion por nombre de
-- fichero, asi que no podian coexistir: se renumera a 020 y la 015 de main queda
-- intacta. Esta migracion es acumulativa (no revierte nada de la 015 de main).
-- ============================================================================

BEGIN;

-- 1. Storage schema y bucket kyc-documents privado
--
-- Fusion: esta seccion es equivalente a la de la 016 de main (mismo bucket y
-- mismas politicas). Se envuelve en el mismo guardia que la 016: si el
-- contenedor storage-api todavia no ha creado storage.buckets/storage.objects,
-- la migracion avisa y continua en vez de abortar y bloquear el resto de la
-- secuencia.
CREATE SCHEMA IF NOT EXISTS storage;

GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role, authenticator, postgres;
GRANT ALL ON SCHEMA storage TO supabase_storage_admin, supabase_admin;

DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
        RAISE NOTICE 'storage.buckets/storage.objects aun no existen; inicia el contenedor storage-api y reaplica --force 020.';
        RETURN;
    END IF;

    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
        'kyc-documents',
        'kyc-documents',
        false,
        5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE SET
        public = false,
        file_size_limit = 5242880,
        allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

    ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Allow authenticated and anon read storage buckets" ON storage.buckets;
    CREATE POLICY "Allow authenticated and anon read storage buckets"
        ON storage.buckets FOR SELECT
        TO anon, authenticated
        USING (true);

    DROP POLICY IF EXISTS "Borrowers can upload own KYC documents" ON storage.objects;
    CREATE POLICY "Borrowers can upload own KYC documents"
        ON storage.objects FOR INSERT
        TO authenticated
        WITH CHECK (
            bucket_id = 'kyc-documents'
            AND (storage.foldername(name))[1] = auth.uid()::text
        );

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

    DROP POLICY IF EXISTS "Only service role deletes KYC documents" ON storage.objects;
    CREATE POLICY "Only service role deletes KYC documents"
        ON storage.objects FOR DELETE
        TO service_role
        USING (bucket_id = 'kyc-documents');
END $$;

-- 2. Revocacion total de TRUNCATE
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- 3. FORCE ROW LEVEL SECURITY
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

-- 4. update_bcv_rate con rol check y search_path seguro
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

-- 5. mark_notifications_read con validacion caller y search_path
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

-- 6. Eliminacion de clausulas permisivas y revocacion anonima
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

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.ubii_system_settings FROM anon, authenticated, PUBLIC;
REVOKE ALL ON TABLE public.ubii_staff_sessions FROM anon, authenticated, PUBLIC;
GRANT ALL ON TABLE public.ubii_staff_sessions TO service_role, postgres;

-- 7. search_path seguro en todas las funciones SECURITY DEFINER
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
