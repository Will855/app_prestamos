-- ============================================================================
-- UBII LENDING - MIGRACION: IDENTIDAD DEL CALLER CORRECTA EN LAS RPC
-- Fecha: 2026-11-20
--
-- Hallazgo (test adversarial KYC-05, verificado con ejecucion real):
--
--   Las 6 RPC de Ubii que validan pertenencia usaban:
--
--       v_caller := NULLIF(current_setting('request.jwt.claim.sub', TRUE), '')::uuid;
--
--   PostgREST v12+ (el que usa Supabase) ya NO expone cada claim como un
--   GUC individual: expone el JWT completo como JSON en
--   `request.jwt.claims`. El GUC `request.jwt.claim.sub` NO existe.
--
--   Probe empirico (con token de sesion valido):
--       claims      = {"sub":"344554f9-...","role":"authenticated",...}
--       claim_sub   = null
--
--   Consecuencia: `current_setting(...)` devolvia NULL, `v_caller` quedaba
--   NULL, y la comprobacion `IF v_caller IS NOT NULL THEN ... END IF` NUNCA
--   se ejecutaba. Es decir: TODAS las guardas de propiedad estaban
--   anuladas desde que se escribieron.
--
--   Impacto medido (KYC-05):
--     - Un prestatario envia KYC (fotos) sobre el perfil de OTRA persona.
--     - HTTP 200. "Recaudos recibidos. La mesa de control revisara su
--       identidad."
--     - La victima queda con kyc_status = 'pending_review' y su linea de
--       credito SUSPENDIDA: el atacante puede bloquear la linea de credito
--       de cualquier cliente cuyo UUID conozca.
--
--   Lo mismo afecta a:
--     - approve_ubii_kyc / reject_ubii_kyc: la guarda de "solo el backend
--       opera la mesa de control" nunca se ejecutaba.
--     - register_ubii_user: se podia registrar un perfil ajeno.
--     - get_ubii_user_data: la guarda de "solo mi dashboard" no se ejecutaba.
--     - create_ubii_binance_order: se podia abrir una orden de cobro a
--       nombre de otro perfil.
--
-- Correccion:
--   1. Nueva funcion auxiliar `public.ubii_caller_id()` que obtiene el
--      identificador del usuario autenticado leyendo PRIMERO
--      `request.jwt.claims` (JSON, PostgREST v12+) y como respaldo
--      `request.jwt.claim.sub` (PostgREST v11 y anteriores).
--   2. Las 6 RPC se re-declaran CON SU FIRMA EXPLICITA y usan el helper.
--
--   NOTA TECNICA (por que se re-declaran y no se parchean en sitio):
--   `pg_proc.prosrc` solo contiene el CUERPO de la funcion, no su
--   declaracion. Un `CREATE OR REPLACE` armado con el cuerpo suelto hace
--   que PostgreSQL reinterprete los nombres de parametro y falle con
--   "cannot change name of input parameter". Por eso cada RPC se
--   re-declara aqui con su firma completa.
--
-- Semantica del helper:
--   - Con sesion de navegador -> UUID del usuario autenticado.
--   - Sin sesion (conexion del backend como postgres) -> NULL: la RPC se
--     ejecuta como operacion de servidor. Es lo que se quiere: el backend
--     ya valida la propiedad en la capa HTTP con el actor real (20
--     llamadas a requireProfileId en las rutas).
--   - Peticion anonima -> NULL, y las funciones afectadas no tienen EXECUTE
--     para anon, asi que no son alcanzables sin sesion.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Funcion auxiliar: identificador del usuario autenticado
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.ubii_caller_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_claims TEXT;
    v_sub TEXT;
BEGIN
    -- PostgREST v12+: el JWT completo viene como JSON.
    v_claims := current_setting('request.jwt.claims', TRUE);

    IF v_claims IS NOT NULL AND v_claims <> '' THEN
        BEGIN
            v_sub := v_claims::jsonb ->> 'sub';
        EXCEPTION WHEN OTHERS THEN
            v_sub := NULL;
        END;

        IF v_sub IS NOT NULL AND v_sub <> '' THEN
            BEGIN
                RETURN v_sub::uuid;
            EXCEPTION WHEN OTHERS THEN
                RETURN NULL;
            END;
        END IF;
    END IF;

    -- PostgREST v11 y anteriores: claim individual.
    v_sub := current_setting('request.jwt.claim.sub', TRUE);

    IF v_sub IS NOT NULL AND v_sub <> '' THEN
        BEGIN
            RETURN v_sub::uuid;
        EXCEPTION WHEN OTHERS THEN
            RETURN NULL;
        END;
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.ubii_caller_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ubii_caller_id() FROM anon;
GRANT EXECUTE ON FUNCTION public.ubii_caller_id() TO authenticated, service_role, postgres;

COMMENT ON FUNCTION public.ubii_caller_id() IS
    'UUID del usuario autenticado que invoca la RPC (NULL si es una llamada interna del backend). Compatible con PostgREST v12+ (request.jwt.claims) y v11 (request.jwt.claim.sub).';

-- ----------------------------------------------------------------------------
-- 2. submit_ubii_kyc: la firma ya tiene defaults, se elimina y recrea
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN);

CREATE FUNCTION public.submit_ubii_kyc(
    p_profile_id UUID,
    p_document_photo TEXT,
    p_selfie_photo TEXT,
    p_ip_address VARCHAR DEFAULT NULL,
    p_device_fingerprint VARCHAR DEFAULT NULL,
    p_cne_match BOOLEAN DEFAULT FALSE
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
    v_caller := public.ubii_caller_id();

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

    PERFORM public.validate_ubii_kyc_image(p_document_photo, 'la cedula');
    PERFORM public.validate_ubii_kyc_image(p_selfie_photo, 'el selfie');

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

-- ----------------------------------------------------------------------------
-- 3. register_ubii_user
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR);

CREATE FUNCTION public.register_ubii_user(
    p_auth_user_id UUID,
    p_cedula_type VARCHAR,
    p_cedula_number VARCHAR,
    p_first_name VARCHAR,
    p_last_name VARCHAR,
    p_phone VARCHAR,
    p_email VARCHAR,
    p_occupation VARCHAR DEFAULT 'Independiente',
    p_monthly_income NUMERIC DEFAULT 250.00,
    p_birth_date DATE DEFAULT NULL,
    p_device_fingerprint VARCHAR DEFAULT NULL,
    p_ip_address VARCHAR DEFAULT NULL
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
    v_caller := public.ubii_caller_id();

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

-- ----------------------------------------------------------------------------
-- 4. get_ubii_user_data
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.get_ubii_user_data(UUID);

CREATE FUNCTION public.get_ubii_user_data(p_auth_user_id UUID)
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
    v_caller := public.ubii_caller_id();

    -- Si hay sesion de navegador, solo puede consultar su propio dashboard.
    IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
        RAISE EXCEPTION
            'Acceso denegado: el dashboard solicitado no corresponde a la sesion activa.'
            USING ERRCODE = '42501';
    END IF;

    -- Sin sesion de navegador: solo el backend (rol postgres / service_role).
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
                        'amountDue', i.amount_due,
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

-- ----------------------------------------------------------------------------
-- 5. approve_ubii_kyc: la mesa de control la opera EXCLUSIVAMENTE el backend
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER);

CREATE FUNCTION public.approve_ubii_kyc(
    p_profile_id UUID,
    p_notes VARCHAR DEFAULT 'Aprobado por la mesa de control Ubii',
    p_reviewer_id UUID DEFAULT NULL,
    p_risk_score INTEGER DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile RECORD;
    v_old_kyc_status VARCHAR;
    v_already_approved BOOLEAN;
    v_caller UUID;
BEGIN
    -- ------------------------------------------------------------------
    -- Guarda de ownership (defensa en profundidad).
    --
    -- Si la invocacion viene con sesion de navegador, el actor debe ser
    -- personal autorizado. La RPC no puede consultar ubii_staff directamente
    -- desde una sesion anonima, asi que se valida contra el rol del JWT.
    -- ------------------------------------------------------------------
    v_caller := public.ubii_caller_id();

    IF v_caller IS NOT NULL THEN
        RAISE EXCEPTION
            'Acceso denegado: la mesa de control opera unicamente a traves del backend autorizado.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_profile
    FROM public.ubii_profiles
    WHERE id = p_profile_id
    FOR UPDATE;

    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    v_old_kyc_status := v_profile.kyc_status;

    -- ------------------------------------------------------------------
    -- Guarda de idempotencia (KYC-03).
    --
    -- Si el perfil YA esta aprobado, la operacion es un replay. Se devuelve
    -- el resultado sin duplicar la transaccion de gamificacion ni la
    -- notificacion.
    -- ------------------------------------------------------------------
    v_already_approved := (v_old_kyc_status = 'approved');

    IF v_already_approved THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'idempotent', TRUE,
            'status', 'approved',
            'already_approved', TRUE,
            'message', 'La identidad ya habia sido aprobada. No se generaron efectos duplicados.'
        );
    END IF;

    UPDATE public.ubii_profiles
    SET kyc_status = 'approved',
        updated_at = NOW()
    WHERE id = p_profile_id;

    UPDATE public.ubii_credit_lines
    SET status = 'active',
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    UPDATE public.ubii_kyc_verifications
    SET status = 'approved',
        reviewer_id = p_reviewer_id,
        reviewer_notes = p_notes,
        risk_score = COALESCE(p_risk_score, 10),
        reviewed_at = NOW(),
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        p_profile_id,
        'level_up',
        'Identidad Aprobada por Cumplimiento',
        'Documentos verificados exitosamente. Tu linea de credito Semilla de $50 USD ya esta disponible para usar.',
        50.00,
        TRUE,
        NOW()
    );

    PERFORM public.create_ubii_notification(
        p_profile_id,
        'Identidad Aprobada con Exito',
        'Tu cuenta ha sido aprobada por nuestro equipo de cumplimiento. Tu linea de credito Semilla ($50 USD) ya esta activa.',
        'kyc',
        jsonb_build_object('status', 'approved', 'notes', p_notes)
    );

    PERFORM public.log_ubii_audit(
        'APPROVE_KYC',
        'compliance',
        p_reviewer_id,
        p_profile_id,
        'ubii_kyc_verifications',
        NULL,
        jsonb_build_object('kyc_status', v_old_kyc_status),
        jsonb_build_object(
            'kyc_status', 'approved',
            'notes', p_notes,
            'risk_score', p_risk_score
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'status', 'approved',
        'idempotent', FALSE,
        'message', 'Perfil y linea de credito aprobados exitosamente.'
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. reject_ubii_kyc
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.reject_ubii_kyc(UUID, VARCHAR, UUID);

CREATE FUNCTION public.reject_ubii_kyc(
    p_profile_id UUID,
    p_reason VARCHAR DEFAULT 'Documento ilegible o selfie no coincide',
    p_reviewer_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile RECORD;
    v_old_kyc_status VARCHAR;
    v_caller UUID;
BEGIN
    v_caller := public.ubii_caller_id();

    IF v_caller IS NOT NULL THEN
        RAISE EXCEPTION
            'Acceso denegado: la mesa de control opera unicamente a traves del backend autorizado.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_profile
    FROM public.ubii_profiles
    WHERE id = p_profile_id
    FOR UPDATE;

    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    v_old_kyc_status := v_profile.kyc_status;

    IF v_old_kyc_status = 'rejected' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'idempotent', TRUE,
            'status', 'rejected',
            'already_rejected', TRUE,
            'message', 'La identidad ya habia sido rechazada. No se generaron efectos duplicados.'
        );
    END IF;

    UPDATE public.ubii_profiles
    SET kyc_status = 'rejected',
        updated_at = NOW()
    WHERE id = p_profile_id;

    UPDATE public.ubii_credit_lines
    SET status = 'suspended',
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    UPDATE public.ubii_kyc_verifications
    SET status = 'rejected',
        reviewer_id = p_reviewer_id,
        reviewer_notes = p_reason,
        reviewed_at = NOW(),
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    PERFORM public.log_ubii_audit(
        'REJECT_KYC',
        'compliance',
        p_reviewer_id,
        p_profile_id,
        'ubii_kyc_verifications',
        NULL,
        jsonb_build_object('kyc_status', v_old_kyc_status),
        jsonb_build_object('kyc_status', 'rejected', 'reason', p_reason)
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'status', 'rejected',
        'idempotent', FALSE,
        'message', 'Identidad rechazada con motivo documentado.'
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. create_ubii_binance_order: solo el backend la invoca
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT);

CREATE FUNCTION public.create_ubii_binance_order(
    p_profile_id UUID,
    p_order_type VARCHAR,
    p_amount NUMERIC,
    p_currency VARCHAR DEFAULT 'USDT',
    p_loan_id UUID DEFAULT NULL,
    p_installment_id UUID DEFAULT NULL,
    p_merchant_trade_no VARCHAR DEFAULT NULL,
    p_prepay_id VARCHAR DEFAULT NULL,
    p_qr_content TEXT DEFAULT NULL,
    p_qr_image_url TEXT DEFAULT NULL,
    p_checkout_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_trade_no VARCHAR(64);
    v_order_id UUID;
    v_caller UUID;
    v_base NUMERIC;
    v_igtf NUMERIC;
    v_igtf_rate NUMERIC;
    v_total NUMERIC;
    v_rate_setting NUMERIC;
    v_is_foreign BOOLEAN;
    v_expires TIMESTAMPTZ;
BEGIN
    -- La pasarela de cobro la opera EXCLUSIVAMENTE el backend: el navegador
    -- no puede abrir ordenes de cobro.
    v_caller := public.ubii_caller_id();

    IF v_caller IS NOT NULL THEN
        RAISE EXCEPTION
            'Acceso denegado: la pasarela de cobro opera unicamente a traves del backend autorizado.'
            USING ERRCODE = '42501';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a 0.';
    END IF;

    IF p_order_type NOT IN ('deposit', 'loan_repayment') THEN
        RAISE EXCEPTION 'Tipo de orden invalido: %. Debe ser deposit o loan_repayment.', p_order_type;
    END IF;

    IF p_installment_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_installments i
            JOIN public.ubii_loans l ON l.id = i.loan_id
            WHERE i.id = p_installment_id AND l.profile_id = p_profile_id
        ) THEN
            RAISE EXCEPTION
                'Acceso denegado: la cuota indicada no pertenece a este perfil.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- ------------------------------------------------------------------
    -- Desglose del IGTF (calculado en el servidor, nunca en el cliente).
    -- ------------------------------------------------------------------
    v_is_foreign := COALESCE(p_currency, 'USDT') IN ('USDT', 'USDC');

    SELECT COALESCE((value->>'rate_percent')::NUMERIC, 3.00)
      INTO v_rate_setting
      FROM public.ubii_system_settings
     WHERE key = 'igtf_rate';

    v_igtf_rate := CASE WHEN v_is_foreign THEN COALESCE(v_rate_setting, 3.00) ELSE 0.00 END;

    v_total := ROUND(p_amount, 2);
    v_igtf := ROUND(v_total * v_igtf_rate / 100.00, 2);
    v_base := ROUND(v_total - v_igtf, 2);

    IF v_base <= 0 THEN
        RAISE EXCEPTION 'El monto no alcanza a cubrir el impuesto IGTF.';
    END IF;

    v_trade_no := COALESCE(
        NULLIF(TRIM(p_merchant_trade_no), ''),
        'BIN-' || to_char(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(random() * 100000000)::TEXT, 8, '0')
    );

    v_expires := NOW() + INTERVAL '15 minutes';

    INSERT INTO public.ubii_binance_orders (
        profile_id, merchant_trade_no, prepay_id, order_type, loan_id, installment_id,
        currency, amount, base_amount_usd, igtf_amount_usd, igtf_rate_percent,
        fiat_amount_usd, status, qr_content, qr_image_url, checkout_url,
        expires_at, created_at, updated_at
    ) VALUES (
        p_profile_id, v_trade_no, p_prepay_id, p_order_type, p_loan_id, p_installment_id,
        COALESCE(p_currency, 'USDT'), v_total, v_base, v_igtf, v_igtf_rate,
        v_base, 'INITIAL', p_qr_content, p_qr_image_url, p_checkout_url,
        v_expires, NOW(), NOW()
    )
    RETURNING id INTO v_order_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'orderId', v_order_id,
        'merchantTradeNo', v_trade_no,
        'amount', v_total,
        'baseAmountUSD', v_base,
        'igtfAmountUSD', v_igtf,
        'igtfRatePercent', v_igtf_rate,
        'currency', COALESCE(p_currency, 'USDT'),
        'expiresAt', v_expires,
        'status', 'INITIAL'
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Permisos finales
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) FROM anon;
GRANT EXECUTE ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) FROM anon;
GRANT EXECUTE ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) TO authenticated;

REVOKE ALL ON FUNCTION public.get_ubii_user_data(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_ubii_user_data(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_ubii_user_data(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER) FROM anon;
REVOKE ALL ON FUNCTION public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 9. Limpieza del probe de diagnostico
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.probe_jwt_claims();
DROP FUNCTION IF EXISTS public.probe_helper();

COMMIT;
