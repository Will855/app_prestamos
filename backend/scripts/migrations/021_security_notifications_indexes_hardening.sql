-- =====================================================================
-- 021_security_notifications_indexes_hardening.sql
--
-- Fusion Will855/ramiro -> main: era 018_security_notifications_indexes_hardening en
-- la rama Will855/ramiro; se renumera a 021 para que la secuencia quede consecutiva
-- (018..020 son las otras tres migraciones de la rama renumeradas).
--
-- Remediaciónde vulnerabilidades críticas, altas y confiabilidad:
-- 1. [CRIT-05] IDOR en get_ubii_notifications: validación de caller_id
--    (dueño o staff activo) y acotamiento de p_limit [1..100].
-- 2. [CRIT-06] Recreación de v_ubii_staff_directory con WITH (security_invoker = true).
-- 3. [Alto-01] Revocación de permisos residuales en storage.objects y storage.buckets.
-- 4. [Alto-02] Revocación de EXECUTE a authenticated en cleanup_ubii_binance_nonces
--    y register_ubii_binance_nonce (restringidas a service_role).
-- 5. [CRIT-07] Creación de 12 índices btree sobre Foreign Keys críticas sin soporte.
-- 6. [Medio-04] Truncado preventivo a 45 caracteres en log_ubii_audit para ip_address.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. get_ubii_notifications con control de acceso y límites seguros
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_ubii_notifications(
    p_profile_id uuid,
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_unread_count INT;
    v_total INT;
    v_notifications JSONB;
    v_caller UUID;
    v_is_staff BOOLEAN := false;
    v_limit INT;
    v_offset INT;
BEGIN
    v_caller := public.ubii_caller_id();

    -- Si la llamada proviene de PostgREST / JWT, exigir que sea dueño del perfil o staff
    IF v_caller IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM public.ubii_staff
            WHERE auth_user_id = v_caller AND status = 'active'
        ) INTO v_is_staff;

        IF NOT v_is_staff AND NOT EXISTS (
            SELECT 1 FROM public.ubii_profiles
            WHERE id = p_profile_id AND auth_user_id = v_caller
        ) THEN
            RAISE EXCEPTION 'Acceso denegado: el perfil indicado no pertenece a la sesion activa.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- Acotar paginación defensiva para evitar DoS por p_limit ilimitado
    v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
    v_offset := GREATEST(COALESCE(p_offset, 0), 0);

    SELECT COUNT(*) INTO v_unread_count
    FROM public.ubii_notifications
    WHERE profile_id = p_profile_id AND is_read = false;

    SELECT COUNT(*) INTO v_total
    FROM public.ubii_notifications
    WHERE profile_id = p_profile_id;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', n.id,
                'title', n.title,
                'body', n.body,
                'type', n.type,
                'metadata', n.metadata,
                'isRead', n.is_read,
                'createdAt', n.created_at
            ) ORDER BY n.created_at DESC
        ), '[]'::jsonb
    ) INTO v_notifications
    FROM (
        SELECT *
        FROM public.ubii_notifications
        WHERE profile_id = p_profile_id
        ORDER BY created_at DESC
        LIMIT v_limit OFFSET v_offset
    ) n;

    RETURN jsonb_build_object(
        'unreadCount', v_unread_count,
        'total', v_total,
        'notifications', v_notifications,
        'limit', v_limit,
        'offset', v_offset
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_ubii_notifications(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ubii_notifications(uuid, integer, integer) TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. Revocación de funciones Binance de uso interno / cron
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.cleanup_ubii_binance_nonces() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_ubii_binance_nonces() TO service_role;

REVOKE ALL ON FUNCTION public.register_ubii_binance_nonce(character varying, character varying) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_ubii_binance_nonce(character varying, character varying) TO service_role;

-- ---------------------------------------------------------------------
-- 3. Vista v_ubii_staff_directory con security_invoker = true
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_ubii_staff_directory WITH (security_invoker = true) AS
SELECT s.id,
    s.full_name,
    s.role,
    s.branch_id,
    b.name AS branch_name,
    b.code AS branch_code,
    s.status,
    s.created_at
FROM public.ubii_staff s
  LEFT JOIN public.ubii_branches b ON b.id = s.branch_id;

ALTER VIEW public.v_ubii_staff_directory OWNER TO supabase_admin;
REVOKE ALL ON public.v_ubii_staff_directory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_ubii_staff_directory TO service_role;

-- ---------------------------------------------------------------------
-- 4. Índices btree sobre Foreign Keys sin soporte
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_ubii_installments_loan_id ON public.ubii_installments (loan_id);
CREATE INDEX IF NOT EXISTS idx_ubii_loans_profile_id ON public.ubii_loans (profile_id);
CREATE INDEX IF NOT EXISTS idx_ubii_loans_assigned_by ON public.ubii_loans (assigned_by);
CREATE INDEX IF NOT EXISTS idx_ubii_binance_orders_installment_id ON public.ubii_binance_orders (installment_id);
CREATE INDEX IF NOT EXISTS idx_ubii_binance_orders_loan_id ON public.ubii_binance_orders (loan_id);
CREATE INDEX IF NOT EXISTS idx_ubii_payment_requests_payer_id ON public.ubii_payment_requests (payer_id);
CREATE INDEX IF NOT EXISTS idx_ubii_payments_binance_order_id ON public.ubii_payments (binance_order_id);
CREATE INDEX IF NOT EXISTS idx_ubii_payments_collected_by ON public.ubii_payments (collected_by);
CREATE INDEX IF NOT EXISTS idx_ubii_payments_loan_id ON public.ubii_payments (loan_id);
CREATE INDEX IF NOT EXISTS idx_ubii_payments_profile_id ON public.ubii_payments (profile_id);
CREATE INDEX IF NOT EXISTS idx_ubii_staff_sessions_branch_id ON public.ubii_staff_sessions (branch_id);
CREATE INDEX IF NOT EXISTS idx_ubii_transactions_profile_id ON public.ubii_transactions (profile_id);

-- ---------------------------------------------------------------------
-- 5. Revocación de permisos residuales en Storage
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
        REVOKE INSERT, UPDATE, DELETE ON storage.buckets FROM anon, authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
        REVOKE ALL ON storage.objects FROM anon;
        REVOKE UPDATE, DELETE ON storage.objects FROM authenticated;
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 6. Truncamiento preventivo en log_ubii_audit
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_ubii_audit(
    p_action character varying,
    p_category character varying,
    p_performed_by uuid,
    p_target_profile_id uuid,
    p_entity_type character varying,
    p_entity_id uuid,
    p_old_values jsonb DEFAULT NULL::jsonb,
    p_new_values jsonb DEFAULT NULL::jsonb,
    p_metadata jsonb DEFAULT '{}'::jsonb,
    p_ip_address character varying DEFAULT NULL::character varying,
    p_user_agent text DEFAULT NULL::text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_log_id UUID;
    v_safe_ip VARCHAR(45);
BEGIN
    v_safe_ip := LEFT(TRIM(COALESCE(p_ip_address, '')), 45);
    IF v_safe_ip = '' THEN
        v_safe_ip := NULL;
    END IF;

    INSERT INTO public.ubii_audit_logs (
        action,
        category,
        performed_by,
        target_profile_id,
        entity_type,
        entity_id,
        old_values,
        new_values,
        metadata,
        ip_address,
        user_agent,
        created_at
    ) VALUES (
        p_action,
        p_category,
        p_performed_by,
        p_target_profile_id,
        p_entity_type,
        p_entity_id,
        p_old_values,
        p_new_values,
        COALESCE(p_metadata, '{}'::jsonb),
        v_safe_ip,
        p_user_agent,
        NOW()
    ) RETURNING id INTO v_log_id;

    RETURN v_log_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.log_ubii_audit(character varying, character varying, uuid, uuid, character varying, uuid, jsonb, jsonb, jsonb, character varying, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_ubii_audit(character varying, character varying, uuid, uuid, character varying, uuid, jsonb, jsonb, jsonb, character varying, text) TO service_role;
