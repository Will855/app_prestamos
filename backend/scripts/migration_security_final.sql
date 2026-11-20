-- ============================================================================
-- UBII LENDING - MIGRACION: ENDURECIMIENTO FINAL DE LAS RPC DEL NAVEGADOR
-- Fecha: 2026-11-18
--
-- Contexto:
--   Las funciones marcadas SECURITY DEFINER (owner postgres, BYPASSRLS) no
--   quedan protegidas por la RLS de las tablas. La migracion anterior revoco
--   a `anon` las que mueven dinero, pero quedo un conjunto de funciones que
--   el navegador invoca directamente y que NO validan la pertenencia:
--
--     - get_ubii_user_data(uuid)        -> IDOR: dashboard de cualquier usuario
--     - submit_ubii_kyc(...)            -> KYC de otro perfil
--     - register_ubii_user(...)         -> alta de otro perfil
--     - lookup_ubii_login(varchar)      -> enumeracion de cedula/telefono
--     - transfer_ubii_balance(...)      -> movimientos de saldo desde el cliente
--     - pay_ubii_installment(...)       -> auto-liquidacion de cuota
--
--   Esta migracion:
--     1. Cierra el acceso directo del navegador a las funciones que el
--        backend ya expone de forma autenticada (transfer_ubii_balance,
--        pay_ubii_installment, fulfill_ubii_payment_request).
--     2. Anade validacion de pertenencia (auth.uid()) a las funciones de
--        lectura/alta que el navegador SI necesita, y que solo se ejecutan
--        con sesion iniciada.
--     3. Sustituye lookup_ubii_login por una version que solo devuelve el
--        correo, eliminando la enumeracion de nombre/telefono.
--
--   Nota sobre el patron: las funciones que llama el backend via pool `pg`
--   se ejecutan como `postgres` y por tanto auth.uid() es NULL. Por eso
--   esas funciones NO pueden usar la guarda auth.uid(); su proteccion es
--   que el backend es el unico que las invoca (ya revoked para anon y
--   authenticated en la migracion anterior).
-- ============================================================================

BEGIN;

-- NOTA: la identidad del caller se obtiene con public.ubii_caller_id(),
-- que lee `request.jwt.claims` (PostgREST v12+). El GUC
-- `request.jwt.claim.sub` ya no existe en PostgREST v12+, por lo que leerlo
-- directamente devuelve SIEMPRE NULL y anula la comprobacion.
-- Ver migration_jwt_caller_identity.sql.

-- ----------------------------------------------------------------------------
-- 1. FUNCIONES QUE EL BACKEND INVOCA: sin acceso directo desde el navegador
-- ----------------------------------------------------------------------------

DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT p.oid::regprocedure AS sig
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.proname IN (
                 'transfer_ubii_balance',
                 'pay_ubii_installment',
                 'fulfill_ubii_payment_request',
                 'report_ubii_payment',
                 'add_ubii_bank_account',
                 'create_ubii_payment_request',
                 'create_ubii_notification',
                 'log_ubii_audit'
           )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig);
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 2. get_ubii_user_data: el dashboard solo del propio usuario
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ubii_user_data(p_auth_user_id uuid)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile RECORD;
    v_credit_line RECORD;
    v_active_loan JSONB;
    v_transactions JSONB;
    v_unread_notifications_count INT := 0;
    v_bcv_rate NUMERIC;
    v_result JSONB;
    v_caller UUID;
BEGIN
    -- Identidad de quien llama (claim "sub" del JWT de Supabase).
    -- NULL cuando se invoca desde el backend como rol postgres.
    v_caller := NULLIF(
        public.ubii_caller_id();

    -- Si hay una sesion de navegador, solo puede consultar su propio dashboard.
    IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
        RAISE EXCEPTION
            'Acceso denegado: el dashboard solicitado no corresponde a la sesion activa.'
            USING ERRCODE = '42501';
    END IF;

    -- Sin sesion de navegador: solo el backend (rol postgres / service_role).
    --
    -- OJO: `current_setting('role')` devuelve 'none' dentro de una conexion
    -- del pool `pg` con rol postgres, porque el rol no se fija con SET ROLE.
    -- Por eso la deteccion se hace con `session_user` (el usuario que abrio
    -- la conexion), que si refleja el rol real.
    IF v_caller IS NULL
       AND session_user NOT IN ('postgres', 'supabase_admin')
       AND current_setting('role', TRUE) NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
        RAISE EXCEPTION
            'Acceso denegado: se requiere sesion valida para consultar el dashboard.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_profile
    FROM public.ubii_profiles
    WHERE auth_user_id = p_auth_user_id;

    IF v_profile.id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_credit_line
    FROM public.ubii_credit_lines
    WHERE profile_id = v_profile.id;

    SELECT jsonb_build_object(
        'id', l.id,
        'loanNumber', l.loan_number,
        'amount', l.amount,
        'totalDue', l.total_amount,
        'remainingAmount', l.remaining_amount,
        'termWeeks', l.term_weeks,
        'startDate', l.created_at::date,
        'status', l.status,
        'installments', COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', i.id,
                        'number', i.installment_number,
                        'totalInstallments', i.total_installments,
                        'dueDate', i.due_date,
                        'amount', i.amount,
                        'amountPaid', i.amount_paid,
                        'status', i.status
                    ) ORDER BY i.installment_number
                )
                FROM public.ubii_installments i
                WHERE i.loan_id = l.id
            ), '[]'::jsonb
        )
    ) INTO v_active_loan
    FROM public.ubii_loans l
    WHERE l.profile_id = v_profile.id AND l.status IN ('active', 'in_review')
    ORDER BY l.created_at DESC
    LIMIT 1;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', t.id,
                'type', t.type,
                'title', t.title,
                'description', t.description,
                'date', to_char(t.created_at, 'DD Mon, YYYY'),
                'amount', t.amount,
                'positive', t.positive
            ) ORDER BY t.created_at DESC
        ), '[]'::jsonb
    ) INTO v_transactions
    FROM (
        SELECT t.* FROM public.ubii_transactions t
        WHERE t.profile_id = v_profile.id
        ORDER BY t.created_at DESC
        LIMIT 20
    ) t;

    SELECT COUNT(*) INTO v_unread_notifications_count
    FROM public.ubii_notifications
    WHERE profile_id = v_profile.id AND is_read = false;

    v_bcv_rate := public.get_bcv_rate();

    v_result := jsonb_build_object(
        'profile', jsonb_build_object(
            'id', v_profile.id,
            'name', v_profile.full_name,
            'firstName', v_profile.first_name,
            'lastName', v_profile.last_name,
            'ci', v_profile.cedula_type || '-' || v_profile.cedula_number,
            'cedulaType', v_profile.cedula_type,
            'cedulaNumber', v_profile.cedula_number,
            'phone', v_profile.phone,
            'email', v_profile.email,
            'occupation', v_profile.occupation,
            'monthlyIncome', v_profile.monthly_income,
            'kycStatus', COALESCE(v_profile.kyc_status, 'approved'),
            'tier', COALESCE(v_credit_line.tier, 'bronce'),
            'tierName', CASE
                WHEN v_credit_line.tier = 'bronce' THEN 'Semilla (Bronce)'
                WHEN v_credit_line.tier = 'plata' THEN 'Crecimiento (Plata)'
                WHEN v_credit_line.tier = 'oro' THEN 'Consolidado (Oro)'
                WHEN v_credit_line.tier = 'platino' THEN 'Titanio (Platino)'
                ELSE 'Semilla (Bronce)'
            END,
            'availableLimit', COALESCE(v_credit_line.available_limit, 50.00),
            'totalLimit', COALESCE(v_credit_line.total_limit, 50.00),
            'nextTierLimit', CASE
                WHEN v_credit_line.tier = 'bronce' THEN 150.00
                WHEN v_credit_line.tier = 'plata' THEN 400.00
                WHEN v_credit_line.tier = 'oro' THEN 1000.00
                ELSE 2000.00
            END,
            'score', COALESCE(v_credit_line.credit_score, 350),
            'streak', COALESCE(v_credit_line.payment_streak, 0),
            'paymentsToNextTier', COALESCE(v_credit_line.payments_to_next_tier, 3),
            'activeLoanAmount', COALESCE(v_credit_line.active_loan_amount, 0.00),
            'creditLineStatus', COALESCE(v_credit_line.status, 'active')
        ),
        'activeLoan', v_active_loan,
        'transactions', v_transactions,
        'unreadNotificationsCount', v_unread_notifications_count,
        'bcvRate', v_bcv_rate
    );

    RETURN v_result;
END;
$$;

-- El navegador si la necesita, pero solo con sesion y solo la suya.
REVOKE ALL ON FUNCTION public.get_ubii_user_data(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_ubii_user_data(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_ubii_user_data(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. submit_ubii_kyc: solo sobre el propio perfil
-- ----------------------------------------------------------------------------

-- La version previa tiene parametros con valor por defecto: CREATE OR REPLACE
-- no puede eliminar esos defaults, asi que se elimina primero.
DROP FUNCTION IF EXISTS public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN);

CREATE FUNCTION public.submit_ubii_kyc(
    p_profile_id UUID,
    p_document_photo TEXT,
    p_selfie_photo TEXT,
    p_ip_address VARCHAR,
    p_device_fingerprint VARCHAR,
    p_cne_match BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile RECORD;
    v_caller UUID;
BEGIN
    v_caller := NULLIF(
        public.ubii_caller_id();

    IF v_caller IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_profiles
            WHERE id = p_profile_id AND auth_user_id = v_caller
        ) THEN
            RAISE EXCEPTION
                'Acceso denegado: el perfil indicado no pertenece a la sesion activa.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT * INTO v_profile
    FROM public.ubii_profiles
    WHERE id = p_profile_id
    FOR UPDATE;

    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    UPDATE public.ubii_profiles
    SET document_photo_url = p_document_photo,
        selfie_photo_url = p_selfie_photo,
        kyc_status = 'pending_review',
        updated_at = NOW()
    WHERE id = p_profile_id;

    UPDATE public.ubii_credit_lines
    SET status = 'suspended'
    WHERE profile_id = p_profile_id;

    INSERT INTO public.ubii_kyc_verifications (
        profile_id, cedula_type, cedula_number, full_name,
        document_photo_url, selfie_photo_url, status,
        ip_address, device_fingerprint, cne_match, submitted_at, updated_at
    ) VALUES (
        p_profile_id, v_profile.cedula_type, v_profile.cedula_number, v_profile.full_name,
        p_document_photo, p_selfie_photo, 'pending_review',
        p_ip_address, p_device_fingerprint, COALESCE(p_cne_match, FALSE), NOW(), NOW()
    )
    ON CONFLICT (profile_id) DO UPDATE SET
        document_photo_url = EXCLUDED.document_photo_url,
        selfie_photo_url = EXCLUDED.selfie_photo_url,
        status = 'pending_review',
        ip_address = EXCLUDED.ip_address,
        device_fingerprint = EXCLUDED.device_fingerprint,
        cne_match = EXCLUDED.cne_match,
        submitted_at = NOW(),
        updated_at = NOW(),
        rejection_reason = NULL,
        reviewed_at = NULL;

    RETURN jsonb_build_object(
        'success', TRUE,
        'profile_id', p_profile_id,
        'status', 'pending_review',
        'message', 'Recaudos recibidos. La mesa de control revisara su identidad.'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) FROM anon;
GRANT EXECUTE ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. register_ubii_user: el alta solo puede hacerse sobre la propia cuenta
-- ----------------------------------------------------------------------------

-- Igual que arriba: la version previa declara defaults en varios parametros.
DROP FUNCTION IF EXISTS public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR);

CREATE FUNCTION public.register_ubii_user(
    p_auth_user_id UUID,
    p_cedula_type VARCHAR,
    p_cedula_number VARCHAR,
    p_first_name VARCHAR,
    p_last_name VARCHAR,
    p_phone VARCHAR,
    p_email VARCHAR,
    p_occupation VARCHAR,
    p_monthly_income NUMERIC,
    p_birth_date DATE,
    p_device_fingerprint VARCHAR,
    p_ip_address VARCHAR
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile_id UUID;
    v_credit_line_id UUID;
    v_caller UUID;
BEGIN
    v_caller := NULLIF(
        public.ubii_caller_id();

    IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
        RAISE EXCEPTION
            'Acceso denegado: no se puede registrar un perfil ajeno a la sesion activa.'
            USING ERRCODE = '42501';
    END IF;

    IF EXISTS (SELECT 1 FROM public.ubii_profiles WHERE auth_user_id = p_auth_user_id) THEN
        RAISE EXCEPTION 'Este usuario ya tiene un perfil registrado.';
    END IF;

    INSERT INTO public.ubii_profiles (
        auth_user_id, cedula_type, cedula_number, first_name, last_name,
        phone, email, occupation, monthly_income, birth_date,
        device_fingerprint, ip_address, kyc_status
    ) VALUES (
        p_auth_user_id, p_cedula_type, p_cedula_number, p_first_name, p_last_name,
        p_phone, LOWER(p_email), p_occupation, COALESCE(p_monthly_income, 250.00), p_birth_date,
        p_device_fingerprint, p_ip_address, 'pending_review'
    )
    RETURNING id INTO v_profile_id;

    INSERT INTO public.ubii_credit_lines (
        profile_id, tier, total_limit, available_limit,
        active_loan_amount, credit_score, payment_streak, payments_to_next_tier, status
    ) VALUES (
        v_profile_id, 'bronce', 50.00, 50.00, 0.00, 350, 0, 3, 'suspended'
    )
    RETURNING id INTO v_credit_line_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'profile', jsonb_build_object(
            'id', v_profile_id,
            'auth_user_id', p_auth_user_id,
            'full_name', p_first_name || ' ' || p_last_name,
            'cedula', p_cedula_type || '-' || p_cedula_number,
            'phone', p_phone,
            'email', LOWER(p_email),
            'kyc_status', 'pending_review'
        ),
        'creditLine', jsonb_build_object(
            'id', v_credit_line_id,
            'tier', 'bronce',
            'total_limit', 50.00,
            'available_limit', 50.00,
            'status', 'suspended'
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) FROM anon;
GRANT EXECUTE ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. lookup_ubii_login -> version minima: solo devuelve el correo
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.lookup_ubii_login_email(VARCHAR);

CREATE FUNCTION public.lookup_ubii_login_email(p_identifier VARCHAR)
RETURNS TABLE (email VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_trimmed VARCHAR(120);
    v_digits VARCHAR(30);
    v_email VARCHAR;
BEGIN
    v_trimmed := TRIM(p_identifier);
    v_digits := REGEXP_REPLACE(v_trimmed, '[^\d]', '', 'g');

    SELECT LOWER(p.email) INTO v_email
    FROM public.ubii_profiles p
    WHERE (v_digits <> '' AND (p.cedula_number = v_digits OR p.phone = v_digits))
       OR p.cedula_number = v_trimmed
       OR (p.cedula_type || '-' || p.cedula_number) = UPPER(v_trimmed)
       OR p.phone = v_trimmed
       OR p.email = LOWER(v_trimmed)
    LIMIT 1;

    IF v_email IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY SELECT v_email;
END;
$$;

-- La version original (nombre + telefono) se retira del acceso publico.
REVOKE ALL ON FUNCTION public.lookup_ubii_login(VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lookup_ubii_login(VARCHAR) FROM anon;
REVOKE ALL ON FUNCTION public.lookup_ubii_login(VARCHAR) FROM authenticated;

REVOKE ALL ON FUNCTION public.lookup_ubii_login_email(VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_ubii_login_email(VARCHAR) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. TABLA ubii_staff: el personal solo se ve a si mismo via RLS, pero el
--    backend necesita listar colleagues. Se abre lectura autenticada de
--    columnas no sensibles mediante una vista.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_ubii_staff_directory AS
SELECT s.id,
       s.full_name,
       s.role,
       s.branch_id,
       b.name  AS branch_name,
       b.code  AS branch_code,
       s.status,
       s.created_at
  FROM public.ubii_staff s
  LEFT JOIN public.ubii_branches b ON b.id = s.branch_id;

COMMENT ON VIEW public.v_ubii_staff_directory IS
    'Directorio de personal: sin cedula, correo ni telefono. Solo para UI de la app.';

-- ----------------------------------------------------------------------------
-- 7. LIMPIEZA: la vista de directorio no expone PII al cliente
-- ----------------------------------------------------------------------------

REVOKE ALL ON public.v_ubii_staff_directory FROM anon;

COMMIT;
