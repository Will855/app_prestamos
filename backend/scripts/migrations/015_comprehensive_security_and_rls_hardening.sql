-- ============================================================================
-- UBII LENDING - MIGRACION 015: HARDENING INTEGRAL POSTGRES, RLS, TIMEOUTS Y KYC
-- Fecha: 2026-11-28
-- ----------------------------------------------------------------------------
-- Resuelve los hallazgos de auditoria de BD, RLS, reverse engineering y salud:
--   1. Revoca TRUNCATE (que ignora RLS) y permisos excesivos en public.
--   2. Protege public.ubii_schema_migrations con RLS y acceso exclusivo admin.
--   3. Bloquea update_bcv_rate de PUBLIC/anon/authenticated y agrega defensa
--      en profundidad interna.
--   4. Elimina IDOR en mark_notifications_read validando ubicacion de perfil.
--   5. Elimina clausulas `OR auth.uid() IS NULL` en ubii_transfers y
--      ubii_payment_requests.
--   6. Fija `SET search_path = public, pg_temp` en todas las funciones
--      SECURITY DEFINER para neutralizar search_path hijacking.
--   7. Habilita FORCE ROW LEVEL SECURITY en tablas criticas.
--   8. Configura statement_timeout e idle_in_transaction_session_timeout en
--      roles de API para prevenir caidas por agotamiento de conexiones.
--   9. Endurece validate_ubii_kyc_image (sin SVG XSS, acepta bucket storage://).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. REVOCAR PRIVILEGIOS DESTRUCTIVOS Y ACCESOS ANONIMOS INDEBIDOS
-- ----------------------------------------------------------------------------
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.ubii_system_settings FROM anon;
GRANT SELECT ON public.ubii_system_settings TO anon, authenticated;

REVOKE ALL ON public.ubii_staff_sessions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ubii_staff_sessions TO service_role, postgres;

REVOKE ALL ON public.ubii_staff FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_staff FROM authenticated;

-- Tablas financieras y de auditoria: modificacion exclusiva via backend / RPCs
REVOKE INSERT, UPDATE, DELETE ON public.ubii_loans FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_credit_lines FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_installments FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_audit_logs FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_transfers FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_payments FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_kyc_verifications FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_binance_orders FROM authenticated;
REVOKE ALL ON public.ubii_binance_nonces FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ubii_binance_nonces TO service_role, postgres;

-- Proteger tabla de control de migraciones
ALTER TABLE public.ubii_schema_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ubii_schema_migrations FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ubii_schema_migrations TO service_role, postgres;

DROP POLICY IF EXISTS "Service role full access on ubii_schema_migrations" ON public.ubii_schema_migrations;
CREATE POLICY "Service role full access on ubii_schema_migrations"
    ON public.ubii_schema_migrations
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- ----------------------------------------------------------------------------
-- 2. BLINDAR update_bcv_rate Y mark_notifications_read (PUBLIC / IDOR)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_bcv_rate(
    p_rate NUMERIC,
    p_admin_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
$$;

REVOKE EXECUTE ON FUNCTION public.update_bcv_rate(NUMERIC, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_bcv_rate(NUMERIC, UUID) TO service_role, postgres;

CREATE OR REPLACE FUNCTION public.mark_notifications_read(
    p_profile_id UUID,
    p_notification_ids UUID[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
$$;

REVOKE EXECUTE ON FUNCTION public.mark_notifications_read(UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_read(UUID, UUID[]) TO authenticated, service_role, postgres;

-- ----------------------------------------------------------------------------
-- 3. FIJAR search_path = public, pg_temp EN TODAS LAS FUNCIONES SECURITY DEFINER
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    fn RECORD;
BEGIN
    FOR fn IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.prosecdef = true
    LOOP
        EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', fn.sig);
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. CORREGIR POLITICAS RLS (ELIMINAR OR auth.uid() IS NULL Y FUGAS PENDING)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can view transfers where sender or recipient" ON public.ubii_transfers;
CREATE POLICY "Users can view transfers where sender or recipient"
    ON public.ubii_transfers
    FOR SELECT
    TO authenticated
    USING (
        sender_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
        OR recipient_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can view payment requests" ON public.ubii_payment_requests;
DROP POLICY IF EXISTS "Users can create own payment requests" ON public.ubii_payment_requests;

CREATE POLICY "Users can view payment requests"
    ON public.ubii_payment_requests
    FOR SELECT
    TO authenticated
    USING (
        profile_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
        OR payer_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
    );

CREATE POLICY "Users can create own payment requests"
    ON public.ubii_payment_requests
    FOR INSERT
    TO authenticated
    WITH CHECK (
        profile_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
    );

-- ----------------------------------------------------------------------------
-- 5. HABILITAR FORCE ROW LEVEL SECURITY EN TABLAS SENSIBLES
-- ----------------------------------------------------------------------------
ALTER TABLE public.ubii_profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_credit_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_loans FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_installments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_payments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_transfers FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_payment_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_bank_accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_kyc_verifications FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_audit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_notifications FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_binance_orders FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_binance_nonces FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_otp_verifications FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_staff FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_staff_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_lending_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_schema_migrations FORCE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 6. PREVENCION DE CRASHES: TIMEOUTS EN ROLES DE API (POSTGREST)
-- ----------------------------------------------------------------------------
ALTER ROLE authenticator SET statement_timeout = '15s';
ALTER ROLE authenticator SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE anon SET statement_timeout = '10s';
ALTER ROLE anon SET idle_in_transaction_session_timeout = '15s';
ALTER ROLE authenticated SET statement_timeout = '15s';
ALTER ROLE authenticated SET idle_in_transaction_session_timeout = '30s';

-- ----------------------------------------------------------------------------
-- 7. ENDURECER validate_ubii_kyc_image (SOPORTE BUCKET storage:// Y ANTI-XSS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_ubii_kyc_image(p_image TEXT, p_label TEXT)
RETURNS VOID
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_trimmed TEXT;
    v_len INTEGER;
    v_prefix TEXT;
BEGIN
    v_trimmed := TRIM(COALESCE(p_image, ''));
    IF v_trimmed = '' THEN
        RAISE EXCEPTION 'La imagen de % esta vacia.', p_label
            USING ERRCODE = '22023';
    END IF;

    -- Ruta segura hacia bucket privado kyc-documents (sin path traversal '..')
    IF v_trimmed LIKE 'storage://%' THEN
        IF v_trimmed ~ '^storage://kyc-documents/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$' THEN
            RETURN;
        END IF;
        RAISE EXCEPTION 'La ruta de almacenamiento de % no es valida.', p_label
            USING ERRCODE = '22023';
    END IF;

    v_len := LENGTH(v_trimmed);
    IF v_len > 1500000 THEN
        RAISE EXCEPTION
            'La imagen de % supera el limite permitido (% de bytes). Reduzca la resolucion o comprima la foto.',
            p_label,
            v_len
            USING ERRCODE = '22023';
    END IF;

    -- Rechazar SVG y formatos activos para evitar XSS almacenado
    v_prefix := LOWER(LEFT(v_trimmed, 40));
    IF v_prefix !~ '^data:image/(jpeg|jpg|png|webp);base64,' THEN
        RAISE EXCEPTION
            'La imagen de % no tiene un formato valido (se espera JPEG, PNG o WebP base64, o storage://kyc-documents/...).',
            p_label
            USING ERRCODE = '22023';
    END IF;
END;
$$;

COMMIT;
