-- ============================================================================
-- UBII LENDING - MIGRACION: CIERRE INTEGRAL DE RLS, OTP, BINANCE, P2P Y ORIGINACION
-- Fecha: 2026-11-26
--
-- Fusion Will855/ramiro -> main: este fichero era 014_full_security_hardening en la
-- rama Will855/ramiro. Se renumera a 019 porque main ya ocupa 013..017.
-- Contenido sin cambios respecto a la rama de origen.
--
-- Remedia los hallazgos de la auditoria de caja blanca sobre Auth/Admin y Portal de Pagos:
--   1. RLS y privilegios PostgREST:
--      - Elimina politica residual "Users can update own profile" y revoca
--        escritura directa de authenticated sobre ubii_profiles.
--      - Activa RLS en ubii_lending_rules y revoca permisos de anon/authenticated.
--      - Revoca acceso anonimo y escritura directa en ubii_payment_requests,
--        ubii_transfers, ubii_staff_sessions, ubii_bank_accounts,
--        ubii_otp_verifications y ubii_audit_logs.
--      - Cierra v_ubii_staff_directory para anon y authenticated.
--      - Revoca ALTER DEFAULT PRIVILEGES permisivos hacia authenticated.
--      - Revoca funciones internas/auth de anon y authenticated.
--   2. OTP seguro y consumo atomico:
--      - send_ubii_otp usa CSPRNG (gen_random_uuid) y almacena SHA-256 en
--        ubii_otp_verifications.otp_code; solo accesible por backend.
--      - register_ubii_user consume atomicamente el OTP (consumed_at) y
--        registra terms_accepted_at.
--   3. Separacion de cupo crediticio (available_limit) vs saldo liquido (wallet_balance):
--      - Depositos Binance, P2P y cobros QR operan sobre wallet_balance.
--      - El pago de cuotas y ascensos de nivel no sobrescriben wallet_balance.
--      - P2P y QR exigen kyc_status = 'approved' para emisor y receptor.
--   4. Binance Pay:
--      - Extrae base = total / (1 + rate/100) leyendo igtf_rate desde ubii_lending_rules.
--      - Valida monto en loan_repayment y pasa p_amount explicito a pay_ubii_installment.
--   5. Originacion de creditos:
--      - calculate_ubii_loan_terms exige term_weeks dentro de [min_weeks, max_weeks]
--        y tasa >= 0.
--      - request_ubii_loan y request_ubii_loan_staff validan tier_limits y usan
--        el plazo validado del plan; request_ubii_loan_staff exige rol no-collector
--        y kyc_status = 'approved' con bloqueo FOR UPDATE.
--   6. Pagos y cobranza:
--      - Nueva RPC atomica reject_ubii_payment con FOR UPDATE (no rechaza pagos approved).
--      - record_ubii_field_collection valida daily_cash_limit en efectivo_campo.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Cierre de privilegios por defecto, RLS y vistas en PostgREST
-- ----------------------------------------------------------------------------

DO $$
DECLARE
    v_owner TEXT := current_user;
BEGIN
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated', v_owner);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated', v_owner);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM authenticated', v_owner);
END $$;

-- 1.1 ubii_profiles: solo lectura propia para authenticated; cero escritura directa
DROP POLICY IF EXISTS "Users can update own profile" ON public.ubii_profiles;
DROP POLICY IF EXISTS "Users can read own profile" ON public.ubii_profiles;
REVOKE ALL ON TABLE public.ubii_profiles FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_profiles FROM authenticated;
GRANT SELECT ON TABLE public.ubii_profiles TO authenticated;

-- 1.2 ubii_lending_rules: solo backend (service_role / postgres)
ALTER TABLE public.ubii_lending_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ubii_lending_rules FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ubii_lending_rules TO service_role;

-- 1.3 ubii_payment_requests: sin anon, sin auth.uid() IS NULL, solo SELECT propio
DROP POLICY IF EXISTS "Users can create own payment requests" ON public.ubii_payment_requests;
DROP POLICY IF EXISTS "Users can view payment requests" ON public.ubii_payment_requests;
DROP POLICY IF EXISTS "Borrower can view own payment requests" ON public.ubii_payment_requests;
REVOKE ALL ON TABLE public.ubii_payment_requests FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_payment_requests FROM authenticated;
GRANT SELECT ON TABLE public.ubii_payment_requests TO authenticated;

CREATE POLICY "Borrower can view own payment requests"
    ON public.ubii_payment_requests
    FOR SELECT
    TO authenticated
    USING (
        profile_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
        OR payer_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
    );

-- 1.4 ubii_transfers: sin anon, sin auth.uid() IS NULL, solo SELECT propio
DROP POLICY IF EXISTS "Users can view transfers where sender or recipient" ON public.ubii_transfers;
DROP POLICY IF EXISTS "Borrower can view own transfers" ON public.ubii_transfers;
REVOKE ALL ON TABLE public.ubii_transfers FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_transfers FROM authenticated;
GRANT SELECT ON TABLE public.ubii_transfers TO authenticated;

CREATE POLICY "Borrower can view own transfers"
    ON public.ubii_transfers
    FOR SELECT
    TO authenticated
    USING (
        sender_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
        OR recipient_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
    );

-- 1.5 ubii_staff_sessions: solo service_role
REVOKE ALL ON TABLE public.ubii_staff_sessions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ubii_staff_sessions TO service_role;

-- 1.6 ubii_bank_accounts: solo SELECT propio para authenticated (escrituras via backend)
DROP POLICY IF EXISTS "Borrower can manage own bank accounts" ON public.ubii_bank_accounts;
DROP POLICY IF EXISTS "Borrower can view own bank accounts" ON public.ubii_bank_accounts;
REVOKE ALL ON TABLE public.ubii_bank_accounts FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_bank_accounts FROM authenticated;
GRANT SELECT ON TABLE public.ubii_bank_accounts TO authenticated;

CREATE POLICY "Borrower can view own bank accounts"
    ON public.ubii_bank_accounts
    FOR SELECT
    TO authenticated
    USING (
        profile_id IN (SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid())
    );

-- 1.7 ubii_otp_verifications y ubii_audit_logs: cerradas a navegador
DROP POLICY IF EXISTS "Public can verify otp" ON public.ubii_otp_verifications;
REVOKE ALL ON TABLE public.ubii_otp_verifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ubii_otp_verifications TO service_role;

DROP POLICY IF EXISTS "Borrower can view own audit trail" ON public.ubii_audit_logs;
REVOKE ALL ON TABLE public.ubii_audit_logs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ubii_audit_logs TO service_role;

-- 1.8 Vista de directorio de personal: solo service_role
REVOKE ALL ON TABLE public.v_ubii_staff_directory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.v_ubii_staff_directory TO service_role;

-- 1.9 Tablas auxiliares restantes: quitar escritura directa de authenticated
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_credit_lines FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_loans FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_installments FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_payments FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_transactions FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_binance_orders FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_staff FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_branches FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ubii_system_settings FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ubii_system_settings FROM authenticated;

-- ----------------------------------------------------------------------------
-- 2. Separacion de wallet_balance (liquido) y available_limit (cupo credito)
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_credit_lines
    ADD COLUMN IF NOT EXISTS wallet_balance NUMERIC(12,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.ubii_credit_lines
    DROP CONSTRAINT IF EXISTS ubii_credit_lines_wallet_balance_check;

ALTER TABLE public.ubii_credit_lines
    ADD CONSTRAINT ubii_credit_lines_wallet_balance_check
    CHECK (wallet_balance >= 0);

COMMENT ON COLUMN public.ubii_credit_lines.wallet_balance IS
    'Saldo liquido de billetera (depositos Binance, transferencias P2P y cobros QR). Separado del cupo de credito.';

-- Regla de limites de transferencia P2P en ubii_lending_rules (fuente unica)
INSERT INTO public.ubii_lending_rules (id, payload, description) VALUES
  ('transfer_limits',
   '{"min_transfer": 1.00, "bronce": 100.00, "plata": 300.00, "oro": 1000.00, "platino": 3000.00}'::jsonb,
   'Limites por operacion para transferencias P2P por nivel.')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. OTP con CSPRNG, hash SHA-256 y consumo atomico en register_ubii_user
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_otp_verifications
    ALTER COLUMN otp_code TYPE VARCHAR(128);

ALTER TABLE public.ubii_otp_verifications
    ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.send_ubii_otp(p_identifier character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public
    AS $_$
DECLARE
    v_code VARCHAR(6);
    v_code_hash VARCHAR(128);
    v_recent_count INT;
    v_clean_id VARCHAR(120);
    v_rand_num BIGINT;
BEGIN
    IF p_identifier NOT LIKE '%@%' THEN
        v_clean_id := public.normalize_ubii_phone(p_identifier);
        IF v_clean_id !~ '^(0412|0414|0424|0416|0426)\d{7}$' THEN
            RETURN jsonb_build_object(
                'success', false,
                'message', 'Numero telefonico invalido. Debe pertenecer a una operadora venezolana (0412, 0414, 0424, 0416 o 0426) con 11 digitos.'
            );
        END IF;
    ELSE
        v_clean_id := LOWER(TRIM(p_identifier));
    END IF;

    SELECT COUNT(*) INTO v_recent_count
    FROM public.ubii_otp_verifications
    WHERE identifier = v_clean_id
      AND created_at > NOW() - INTERVAL '15 minutes';

    IF v_recent_count >= 5 THEN
        RETURN jsonb_build_object(
            'success', false,
            'message', 'Demasiadas solicitudes de codigo. Por motivos de seguridad bancaria, intenta en 15 minutos.'
        );
    END IF;

    -- Generacion CSPRNG basada en UUID v4 del sistema operativo.
    v_rand_num := (('x' || SUBSTR(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8))::BIT(32)::BIGINT & x'7fffffff'::BIGINT);
    v_code := LPAD(((v_rand_num % 900000) + 100000)::TEXT, 6, '0');
    v_code_hash := ENCODE(SHA256(CONVERT_TO(v_clean_id || ':' || v_code, 'UTF8')), 'hex');

    INSERT INTO public.ubii_otp_verifications (
        identifier, otp_code, expires_at, attempts, verified
    ) VALUES (
        v_clean_id, v_code_hash, NOW() + INTERVAL '3 minutes', 0, FALSE
    );

    -- Solo el backend puede llamar a esta funcion; este decide como despachar el codigo.
    RETURN jsonb_build_object(
        'success', true,
        'identifier', v_clean_id,
        'message', 'Codigo de seguridad generado exitosamente',
        'code', v_code,
        'expiresInSeconds', 180
    );
END;
$_$;

CREATE OR REPLACE FUNCTION public.verify_ubii_otp(p_identifier character varying, p_code character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public
    AS $$
DECLARE
    v_clean_id VARCHAR(120);
    v_clean_code VARCHAR(10);
    v_expected_hash VARCHAR(128);
    v_rec RECORD;
BEGIN
    IF p_identifier LIKE '%@%' THEN
        v_clean_id := LOWER(TRIM(p_identifier));
    ELSE
        v_clean_id := public.normalize_ubii_phone(p_identifier);
    END IF;

    v_clean_code := TRIM(COALESCE(p_code, ''));
    IF v_clean_code !~ '^\d{6}$' THEN
        RETURN jsonb_build_object(
            'success', false,
            'verified', false,
            'error', 'El codigo OTP debe ser de 6 digitos numericos.'
        );
    END IF;

    SELECT * INTO v_rec
    FROM public.ubii_otp_verifications
    WHERE identifier = v_clean_id
      AND verified = FALSE
      AND consumed_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'verified', false,
            'error', 'No hay un codigo de verificacion activo para este canal. Solicita uno nuevo.'
        );
    END IF;

    IF v_rec.attempts >= 3 THEN
        RETURN jsonb_build_object(
            'success', false,
            'verified', false,
            'error', 'Has excedido el numero maximo de intentos permitidos (3). Solicita un nuevo codigo.'
        );
    END IF;

    IF NOW() > v_rec.expires_at THEN
        RETURN jsonb_build_object(
            'success', false,
            'verified', false,
            'error', 'El codigo de seguridad ha expirado. Solicita un nuevo codigo.'
        );
    END IF;

    v_expected_hash := ENCODE(SHA256(CONVERT_TO(v_clean_id || ':' || v_clean_code, 'UTF8')), 'hex');

    -- Soporta hash SHA-256 (nuevo) y codigo plano residual de filas previas durante transicion.
    IF v_rec.otp_code <> v_expected_hash AND v_rec.otp_code <> v_clean_code THEN
        UPDATE public.ubii_otp_verifications
        SET attempts = attempts + 1
        WHERE id = v_rec.id;

        IF (v_rec.attempts + 1) >= 3 THEN
            RETURN jsonb_build_object(
                'success', false,
                'verified', false,
                'error', 'Has excedido el numero maximo de intentos permitidos (3). Solicita un nuevo codigo.',
                'attemptsRemaining', 0
            );
        ELSE
            RETURN jsonb_build_object(
                'success', false,
                'verified', false,
                'error', 'Codigo de seguridad incorrecto. Te quedan ' || (2 - v_rec.attempts) || ' intento(s).',
                'attemptsRemaining', (2 - v_rec.attempts)
            );
        END IF;
    END IF;

    UPDATE public.ubii_otp_verifications
    SET verified = TRUE
    WHERE id = v_rec.id;

    RETURN jsonb_build_object(
        'success', true,
        'verified', true,
        'message', 'Identidad de canal verificada exitosamente.'
    );
END;
$$;

DROP FUNCTION IF EXISTS public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR, BOOLEAN);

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
    p_ip_address VARCHAR DEFAULT NULL,
    p_terms_accepted BOOLEAN DEFAULT TRUE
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
    v_clean_cedula VARCHAR(15);
    v_clean_phone VARCHAR(25);
    v_clean_email VARCHAR(120);
    v_income NUMERIC;
    v_otp_rec RECORD;
BEGIN
    v_caller := public.ubii_caller_id();

    IF v_caller IS NOT NULL THEN
        RAISE EXCEPTION
            'Acceso denegado: el registro debe ejecutarse a traves del backend autorizado.'
            USING ERRCODE = '42501';
    END IF;

    v_clean_cedula := public.normalize_ubii_cedula(p_cedula_number);
    v_clean_phone := public.normalize_ubii_phone(p_phone);
    v_clean_email := LOWER(TRIM(COALESCE(p_email, '')));
    v_income := COALESCE(p_monthly_income, 250.00);

    IF v_clean_cedula = '' OR LENGTH(v_clean_cedula) < 6 OR LENGTH(v_clean_cedula) > 10 THEN
        RAISE EXCEPTION 'Cedula invalida. Debe contener entre 6 y 10 digitos numericos.'
            USING ERRCODE = '22023';
    END IF;

    IF v_clean_phone !~ '^(0412|0414|0424|0416|0426)\d{7}$' THEN
        RAISE EXCEPTION 'Numero telefonico invalido. Use formato movil venezolano (0412/0414/0424/0416/0426).'
            USING ERRCODE = '22023';
    END IF;

    IF v_clean_email = '' OR v_clean_email NOT LIKE '%@%' THEN
        RAISE EXCEPTION 'Correo electronico invalido.'
            USING ERRCODE = '22023';
    END IF;

    IF v_income <= 0 OR v_income > 1000000 THEN
        RAISE EXCEPTION 'El ingreso mensual declarado debe ser mayor a 0 y menor o igual a 1,000,000 USD.'
            USING ERRCODE = '22023';
    END IF;

    -- Exigir y consumir atomicamente un OTP telefonico verificado reciente.
    SELECT * INTO v_otp_rec
      FROM public.ubii_otp_verifications
     WHERE identifier = v_clean_phone
       AND verified = TRUE
       AND consumed_at IS NULL
       AND created_at > NOW() - INTERVAL '30 minutes'
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE;

    IF v_otp_rec.id IS NULL THEN
        RAISE EXCEPTION
            'Debes verificar el codigo OTP de tu telefono antes de completar el registro.'
            USING ERRCODE = '42501';
    END IF;

    IF EXISTS (SELECT 1 FROM public.ubii_profiles WHERE auth_user_id = p_auth_user_id) THEN
        RAISE EXCEPTION 'Este usuario ya tiene un perfil registrado.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ubii_profiles
         WHERE public.normalize_ubii_cedula(cedula_number) = v_clean_cedula
    ) THEN
        RAISE EXCEPTION 'La cedula indicada ya se encuentra registrada en Ubii.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ubii_profiles
         WHERE public.normalize_ubii_phone(phone) = v_clean_phone
    ) THEN
        RAISE EXCEPTION 'El numero telefonico indicado ya se encuentra registrado en Ubii.';
    END IF;

    UPDATE public.ubii_otp_verifications
       SET consumed_at = NOW()
     WHERE id = v_otp_rec.id;

    INSERT INTO public.ubii_profiles (
        auth_user_id, cedula_type, cedula_number, first_name, last_name,
        phone, email, occupation, monthly_income, birth_date,
        device_fingerprint, ip_address, terms_accepted_at, kyc_status
    ) VALUES (
        p_auth_user_id, UPPER(TRIM(COALESCE(p_cedula_type, 'V'))), v_clean_cedula,
        TRIM(p_first_name), TRIM(p_last_name),
        v_clean_phone, v_clean_email, p_occupation, v_income, p_birth_date,
        p_device_fingerprint,
        CASE WHEN NULLIF(TRIM(COALESCE(p_ip_address, '')), '') IS NOT NULL THEN p_ip_address::INET ELSE NULL END,
        CASE WHEN COALESCE(p_terms_accepted, TRUE) THEN NOW() ELSE NULL END,
        'pending_review'
    )
    RETURNING id INTO v_profile_id;

    INSERT INTO public.ubii_credit_lines (
        profile_id, tier, total_limit, available_limit, wallet_balance,
        active_loan_amount, credit_score, payment_streak, payments_to_next_tier, status
    ) VALUES (
        v_profile_id, 'bronce', 50.00, 50.00, 0.00, 0.00, 350, 0, 3, 'suspended'
    )
    RETURNING id INTO v_credit_line_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'profile', jsonb_build_object(
            'id', v_profile_id,
            'auth_user_id', p_auth_user_id,
            'full_name', TRIM(p_first_name) || ' ' || TRIM(p_last_name),
            'cedula', UPPER(TRIM(COALESCE(p_cedula_type, 'V'))) || '-' || v_clean_cedula,
            'phone', v_clean_phone,
            'email', v_clean_email,
            'kyc_status', 'pending_review'
        ),
        'creditLine', jsonb_build_object(
            'id', v_credit_line_id,
            'tier', 'bronce',
            'total_limit', 50.00,
            'available_limit', 50.00,
            'wallet_balance', 0.00,
            'status', 'suspended'
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.send_ubii_otp(VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_ubii_otp(VARCHAR) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.verify_ubii_otp(VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_ubii_otp(VARCHAR, VARCHAR) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.lookup_ubii_login_email(VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_ubii_login_email(VARCHAR) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR, BOOLEAN) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 4. get_ubii_user_data: incluye walletBalance en el dashboard
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ubii_user_data(p_auth_user_id UUID)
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

    IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
        RAISE EXCEPTION
            'Acceso denegado: el dashboard solicitado no corresponde a la sesion activa.'
            USING ERRCODE = '42501';
    END IF;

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
            'walletBalance', COALESCE(v_credit_line.wallet_balance, 0.00),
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

REVOKE ALL ON FUNCTION public.get_ubii_user_data(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ubii_user_data(UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. Binance Pay + pay_ubii_installment con monto explicito y base IGTF real
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR, NUMERIC);

CREATE FUNCTION public.pay_ubii_installment(
    p_loan_id UUID,
    p_installment_id UUID,
    p_payment_method VARCHAR,
    p_reference_number VARCHAR,
    p_bank_origin VARCHAR,
    p_amount NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_loan RECORD;
    v_installment RECORD;
    v_credit_line RECORD;
    v_profile_id UUID;
    v_all_paid BOOLEAN;
    v_level_up BOOLEAN := false;
    v_new_tier VARCHAR;
    v_new_limit NUMERIC;
    v_new_score INT;
    v_new_streak INT;
    v_next_payments_to_tier INT;
    v_new_active_loan NUMERIC;
    v_new_available_limit NUMERIC;
    v_raw_ref VARCHAR;
    v_clean_ref VARCHAR;
    v_bank_origin VARCHAR;
    v_existing_payment RECORD;
    v_payment_id UUID;
    v_remaining_amount NUMERIC;
    v_installment_remaining NUMERIC;
    v_pay_amount NUMERIC;
    v_amount_due NUMERIC;
    v_applied_to_principal NUMERIC;
    v_tolerance NUMERIC := 0.01;
    v_result JSONB;
BEGIN
    IF p_loan_id IS NULL OR p_installment_id IS NULL THEN
        RAISE EXCEPTION 'p_loan_id y p_installment_id son obligatorios.';
    END IF;

    v_raw_ref := TRIM(COALESCE(p_reference_number, ''));
    IF v_raw_ref = '' THEN
        RAISE EXCEPTION 'El numero de referencia bancaria es obligatorio.';
    END IF;

    IF LENGTH(v_raw_ref) < 4 THEN
        RAISE EXCEPTION 'El numero de referencia debe contener al menos 4 caracteres.';
    END IF;

    v_clean_ref := public.normalize_ubii_reference(v_raw_ref);
    v_bank_origin := COALESCE(NULLIF(TRIM(p_bank_origin), ''), 'Banesco');

    IF p_payment_method = 'pago_movil'
       AND v_raw_ref !~* '^(PM-)?[0-9]{4,15}$' THEN
        RAISE EXCEPTION 'El formato de referencia de Pago Movil es invalido. Debe contener entre 4 y 15 digitos numericos.';
    END IF;

    SELECT * INTO v_existing_payment
    FROM public.ubii_payments
    WHERE public.normalize_ubii_reference(reference_number) = v_clean_ref
      AND bank_origin = v_bank_origin
      AND status IN ('pending_review', 'pending_verification', 'approved')
    LIMIT 1;

    IF v_existing_payment.id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'success', true,
            'idempotent', true,
            'paymentId', v_existing_payment.id,
            'message', 'El comprobante ya fue registrado anteriormente.'
        );
    END IF;

    SELECT * INTO v_installment
    FROM public.ubii_installments
    WHERE id = p_installment_id AND loan_id = p_loan_id
    FOR UPDATE;

    IF v_installment.id IS NULL THEN
        RAISE EXCEPTION 'Cuota no encontrada para el credito especificado.';
    END IF;

    IF v_installment.status = 'paid' THEN
        RAISE EXCEPTION 'Esta cuota ya ha sido pagada previamente.';
    END IF;

    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = p_loan_id
    FOR UPDATE;

    IF v_loan.id IS NULL THEN
        RAISE EXCEPTION 'Prestamo no encontrado.';
    END IF;

    v_profile_id := v_loan.profile_id;

    SELECT * INTO v_credit_line
    FROM public.ubii_credit_lines
    WHERE profile_id = v_profile_id
    FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Linea de credito no encontrada para el usuario.';
    END IF;

    v_installment_remaining := GREATEST(
        0,
        COALESCE(v_installment.amount_due, v_installment.amount - COALESCE(v_installment.amount_paid, 0))
    );

    IF v_installment_remaining <= 0 THEN
        RAISE EXCEPTION 'Esta cuota ya no tiene saldo pendiente.';
    END IF;

    IF p_amount IS NOT NULL THEN
        IF p_amount <= 0 THEN
            RAISE EXCEPTION 'El monto del pago debe ser mayor a cero.';
        END IF;
        IF p_amount > v_installment_remaining + v_tolerance THEN
            RAISE EXCEPTION 'El monto ($%) supera el saldo pendiente de la cuota ($%).', p_amount, v_installment_remaining;
        END IF;
        v_pay_amount := LEAST(ROUND(p_amount, 2), v_installment_remaining);
    ELSE
        v_pay_amount := v_installment_remaining;
    END IF;

    INSERT INTO public.ubii_payments (
        loan_id, profile_id, installment_id, amount, payment_method,
        bank_origin, reference_number, payment_date, status
    ) VALUES (
        p_loan_id, v_profile_id, p_installment_id, v_pay_amount,
        p_payment_method, v_bank_origin, v_clean_ref, CURRENT_DATE, 'approved'
    )
    RETURNING id INTO v_payment_id;

    v_amount_due := GREATEST(0, v_installment_remaining - v_pay_amount);

    IF v_amount_due <= v_tolerance THEN
        v_amount_due := 0;
        v_applied_to_principal := v_installment_remaining;

        UPDATE public.ubii_installments
        SET status = 'paid',
            amount_paid = COALESCE(amount_paid, 0) + v_pay_amount,
            amount_due = 0,
            paid_at = NOW()
        WHERE id = v_installment.id;

        UPDATE public.ubii_installments
        SET status = 'due_soon'
        WHERE loan_id = v_loan.id
          AND installment_number = v_installment.installment_number + 1
          AND status = 'pending';
    ELSE
        v_applied_to_principal := LEAST(v_pay_amount, v_installment_remaining);
        UPDATE public.ubii_installments
        SET status = CASE
                WHEN v_installment.due_date < CURRENT_DATE THEN 'overdue'
                ELSE 'due_soon'
            END,
            amount_paid = COALESCE(amount_paid, 0) + v_pay_amount,
            amount_due = v_amount_due
        WHERE id = v_installment.id;
    END IF;

    SELECT NOT EXISTS (
        SELECT 1 FROM public.ubii_installments
        WHERE loan_id = v_loan.id
          AND (status != 'paid' OR COALESCE(amount_due, 0) > 0)
    ) INTO v_all_paid;

    IF v_all_paid THEN
        v_remaining_amount := 0;
        v_applied_to_principal := GREATEST(v_applied_to_principal, v_loan.remaining_amount);
        UPDATE public.ubii_loans
        SET remaining_amount = 0, status = 'paid', updated_at = NOW()
        WHERE id = v_loan.id;
    ELSE
        v_remaining_amount := GREATEST(0, v_loan.remaining_amount - v_applied_to_principal);
        UPDATE public.ubii_loans
        SET remaining_amount = v_remaining_amount, updated_at = NOW()
        WHERE id = v_loan.id;
    END IF;

    IF v_amount_due = 0 THEN
        v_new_streak := v_credit_line.payment_streak + 1;
        v_new_score := LEAST(1000, v_credit_line.credit_score + 25);
    ELSE
        v_new_streak := v_credit_line.payment_streak;
        v_new_score := v_credit_line.credit_score;
    END IF;

    IF v_amount_due = 0 THEN
        IF v_credit_line.tier = 'bronce' AND v_new_streak >= 3 THEN
            v_level_up := true;
            v_new_tier := 'plata';
            v_new_limit := 150.00;
            v_next_payments_to_tier := 3;
        ELSIF v_credit_line.tier = 'plata' AND v_new_streak >= 6 THEN
            v_level_up := true;
            v_new_tier := 'oro';
            v_new_limit := 400.00;
            v_next_payments_to_tier := 4;
        ELSIF v_credit_line.tier = 'oro' AND v_new_streak >= 10 THEN
            v_level_up := true;
            v_new_tier := 'platino';
            v_new_limit := 1000.00;
            v_next_payments_to_tier := 0;
        ELSE
            v_new_tier := v_credit_line.tier;
            v_new_limit := v_credit_line.total_limit;
            v_next_payments_to_tier := GREATEST(0, v_credit_line.payments_to_next_tier - 1);
        END IF;
    ELSE
        v_new_tier := v_credit_line.tier;
        v_new_limit := v_credit_line.total_limit;
        v_next_payments_to_tier := v_credit_line.payments_to_next_tier;
    END IF;

    v_new_active_loan := GREATEST(0, v_credit_line.active_loan_amount - v_applied_to_principal);
    v_new_available_limit := GREATEST(0, LEAST(v_new_limit, v_credit_line.available_limit + v_applied_to_principal));

    IF v_level_up THEN
        v_new_available_limit := GREATEST(0, v_new_limit - v_new_active_loan);
    END IF;

    UPDATE public.ubii_credit_lines
    SET available_limit = v_new_available_limit,
        active_loan_amount = v_new_active_loan,
        total_limit = v_new_limit,
        tier = v_new_tier,
        credit_score = v_new_score,
        payment_streak = v_new_streak,
        payments_to_next_tier = v_next_payments_to_tier,
        completed_loans_count = CASE WHEN v_all_paid THEN completed_loans_count + 1 ELSE completed_loans_count END,
        updated_at = NOW()
    WHERE id = v_credit_line.id;

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        v_profile_id, 'repayment',
        CASE WHEN v_amount_due = 0
             THEN 'Pago Cuota #' || v_installment.installment_number
             ELSE 'Pago Parcial Cuota #' || v_installment.installment_number END,
        'Ref: ' || v_clean_ref || ' - ' || v_bank_origin
            || CASE WHEN v_amount_due = 0 THEN '' ELSE ' (pendiente ' || v_amount_due || ' USD)' END,
        v_pay_amount, false, NOW()
    );

    PERFORM public.log_ubii_audit(
        'PAY_INSTALLMENT',
        'payments',
        NULL,
        v_profile_id,
        'ubii_payments',
        v_payment_id,
        jsonb_build_object('status', 'pending_review'),
        jsonb_build_object(
            'status', 'approved',
            'amount', v_pay_amount,
            'installment_settled', (v_amount_due = 0),
            'installment_amount_due', v_amount_due,
            'new_score', v_new_score,
            'streak', v_new_streak
        ),
        jsonb_build_object(
            'reference_number', v_clean_ref,
            'bank_origin', v_bank_origin,
            'frappe_loan_id', v_loan.frappe_loan_id,
            'legal_basis', 'Ley de Mensajes de Datos y Firmas Electronicas G.O. 37.076'
        )
    );

    SELECT jsonb_build_object(
        'success', true,
        'paymentId', v_payment_id,
        'loanId', v_loan.id,
        'loanNumber', v_loan.loan_number,
        'installmentId', v_installment.id,
        'installmentNumber', v_installment.installment_number,
        'amountPaid', v_pay_amount,
        'appliedToPrincipal', v_applied_to_principal,
        'installmentSettled', (v_amount_due = 0),
        'installmentAmountDue', v_amount_due,
        'remainingAmount', v_remaining_amount,
        'allPaid', v_all_paid,
        'levelUp', v_level_up,
        'newTier', v_new_tier,
        'newLimit', v_new_limit,
        'newScore', v_new_score,
        'newStreak', v_new_streak,
        'newAvailableLimit', v_new_available_limit,
        'paymentsToNextTier', v_next_payments_to_tier,
        'bankOrigin', v_bank_origin,
        'referenceNumber', v_clean_ref
    ) INTO v_result;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR, NUMERIC) TO service_role, postgres;

-- create_ubii_binance_order: lee IGTF de ubii_lending_rules, divide / (1 + rate) y valida monto contra cuota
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
    v_total NUMERIC;
    v_igtf_rate NUMERIC;
    v_is_foreign BOOLEAN;
    v_rate_setting NUMERIC;
    v_expires TIMESTAMPTZ;
    v_inst RECORD;
    v_inst_due NUMERIC;
BEGIN
    v_caller := public.ubii_caller_id();

    IF v_caller IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_profiles
            WHERE id = p_profile_id AND auth_user_id = v_caller
        ) THEN
            RAISE EXCEPTION
                'Acceso denegado: no se puede crear una orden a nombre de otro perfil.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto de la orden debe ser mayor a cero.';
    END IF;

    IF p_order_type NOT IN ('deposit', 'loan_repayment') THEN
        RAISE EXCEPTION 'Tipo de orden invalido: %', p_order_type;
    END IF;

    IF p_loan_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_loans
            WHERE id = p_loan_id AND profile_id = p_profile_id
        ) THEN
            RAISE EXCEPTION
                'Acceso denegado: el prestamo indicado no pertenece a este perfil.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF p_installment_id IS NOT NULL THEN
        SELECT i.* INTO v_inst
          FROM public.ubii_installments i
          JOIN public.ubii_loans l ON l.id = i.loan_id
         WHERE i.id = p_installment_id AND l.profile_id = p_profile_id
         FOR UPDATE OF i;

        IF v_inst.id IS NULL THEN
            RAISE EXCEPTION
                'Acceso denegado: la cuota indicada no pertenece a este perfil.'
                USING ERRCODE = '42501';
        END IF;

        IF v_inst.status = 'paid' THEN
            RAISE EXCEPTION 'Esta cuota ya fue pagada previamente.';
        END IF;
    END IF;

    v_is_foreign := COALESCE(p_currency, 'USDT') IN ('USDT', 'USDC');

    SELECT (payload ->> 'rate_percent')::NUMERIC
      INTO v_rate_setting
      FROM public.ubii_lending_rules
     WHERE id = 'igtf_rate';

    v_igtf_rate := CASE WHEN v_is_foreign THEN COALESCE(v_rate_setting, 3.00) ELSE 0.00 END;

    -- p_amount incluye IGTF: base = total / (1 + tasa/100)
    v_total := ROUND(p_amount, 2);
    v_base := ROUND(v_total / (1.0 + v_igtf_rate / 100.0), 2);
    v_igtf := ROUND(v_total - v_base, 2);

    IF v_base <= 0 THEN
        RAISE EXCEPTION 'El monto no alcanza a cubrir el impuesto IGTF.';
    END IF;

    IF p_order_type = 'loan_repayment' THEN
        IF p_installment_id IS NULL THEN
            RAISE EXCEPTION 'installmentId es obligatorio para pagos de cuota.';
        END IF;
        v_inst_due := GREATEST(0, COALESCE(v_inst.amount_due, v_inst.amount - COALESCE(v_inst.amount_paid, 0)));
        IF v_base > v_inst_due + 0.02 THEN
            RAISE EXCEPTION 'La base del pago ($%) supera el saldo pendiente de la cuota ($%).', v_base, v_inst_due;
        END IF;
        IF v_base < LEAST(1.00, v_inst_due) THEN
            RAISE EXCEPTION 'El monto minimo de abono es $% USD.', LEAST(1.00, v_inst_due);
        END IF;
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

REVOKE ALL ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) TO service_role, postgres;

-- process_binance_payment: depositos a wallet_balance y pagos de cuota con monto explicito
DROP FUNCTION IF EXISTS public.process_binance_payment(VARCHAR, VARCHAR, JSONB);

CREATE FUNCTION public.process_binance_payment(
    p_merchant_trade_no VARCHAR,
    p_binance_status VARCHAR,
    p_webhook_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order RECORD;
    v_credit_line RECORD;
    v_norm_status VARCHAR;
    v_repay_result JSONB;
    v_igtf_tx_id UUID;
BEGIN
    SELECT * INTO v_order
    FROM public.ubii_binance_orders
    WHERE merchant_trade_no = p_merchant_trade_no
    FOR UPDATE;

    IF v_order.id IS NULL THEN
        RAISE EXCEPTION 'Orden de Binance Pay no encontrada: %', p_merchant_trade_no;
    END IF;

    IF v_order.status = 'PAID' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'idempotent', TRUE,
            'message', 'Orden Binance ya procesada con anterioridad.',
            'merchantTradeNo', v_order.merchant_trade_no,
            'status', 'PAID',
            'paidAt', v_order.paid_at
        );
    END IF;

    IF v_order.expires_at IS NOT NULL
       AND v_order.expires_at < NOW()
       AND v_order.status IN ('INITIAL', 'PENDING') THEN
        UPDATE public.ubii_binance_orders
           SET status = 'EXPIRED',
               failure_reason = 'La orden expiro antes de recibir la notificacion de pago.',
               updated_at = NOW()
         WHERE id = v_order.id;

        RAISE EXCEPTION
            'La orden % expiro el %. No se liquida: se debe reintentar el pago.',
            p_merchant_trade_no,
            v_order.expires_at
            USING ERRCODE = 'P0001';
    END IF;

    v_norm_status := UPPER(TRIM(p_binance_status));

    IF v_norm_status IN ('PAID', 'SUCCESS', 'PAY_SUCCESS') THEN
        UPDATE public.ubii_binance_orders
           SET status = 'PAID',
               paid_at = NOW(),
               confirmed_at = NOW(),
               webhook_payload = COALESCE(p_webhook_payload, '{}'::jsonb),
               updated_at = NOW()
         WHERE id = v_order.id;

        IF v_order.order_type = 'deposit' THEN
            SELECT * INTO v_credit_line
            FROM public.ubii_credit_lines
            WHERE profile_id = v_order.profile_id
            FOR UPDATE;

            IF v_credit_line.id IS NOT NULL THEN
                UPDATE public.ubii_credit_lines
                   SET wallet_balance = wallet_balance + v_order.base_amount_usd,
                       updated_at = NOW()
                 WHERE id = v_credit_line.id;
            END IF;

            INSERT INTO public.ubii_transactions (
                profile_id, type, title, description, amount, positive, created_at
            ) VALUES (
                v_order.profile_id,
                'binance_deposit',
                'Deposito Binance Pay (' || v_order.currency || ')',
                'Recarga de billetera via Binance Pay por ' || v_order.amount || ' ' || v_order.currency
                    || ' (Ref: ' || v_order.merchant_trade_no || ')',
                v_order.base_amount_usd,
                TRUE,
                NOW()
            );

            IF v_order.igtf_amount_usd > 0 THEN
                INSERT INTO public.ubii_transactions (
                    profile_id, type, title, description, amount, positive, created_at
                ) VALUES (
                    v_order.profile_id,
                    'fee',
                    'IGTF (3%) - Deposito Binance Pay',
                    'Impuesto a las Grandes Transacciones Financieras sobre ' || v_order.amount || ' USDT (Ref: '
                        || v_order.merchant_trade_no || ')',
                    v_order.igtf_amount_usd,
                    FALSE,
                    NOW()
                );
            END IF;

            PERFORM public.create_ubii_notification(
                v_order.profile_id,
                'Deposito Binance Pay Exitoso',
                'Tu deposito de ' || v_order.base_amount_usd || ' USD netos ha sido acreditado en tu billetera.',
                'payment',
                jsonb_build_object(
                    'merchantTradeNo', v_order.merchant_trade_no,
                    'amount', v_order.amount,
                    'baseAmountUSD', v_order.base_amount_usd,
                    'igtfAmountUSD', v_order.igtf_amount_usd
                )
            );

        ELSIF v_order.order_type = 'loan_repayment' THEN
            IF v_order.loan_id IS NULL AND v_order.installment_id IS NOT NULL THEN
                SELECT loan_id INTO v_order.loan_id
                FROM public.ubii_installments
                WHERE id = v_order.installment_id;
            END IF;

            IF v_order.loan_id IS NOT NULL AND v_order.installment_id IS NOT NULL THEN
                -- Pasa la base exacta pagada (sin IGTF) para evitar liquidar cuotas completas con montos menores.
                v_repay_result := public.pay_ubii_installment(
                    v_order.loan_id,
                    v_order.installment_id,
                    'binance_pay',
                    v_order.merchant_trade_no,
                    'Binance Pay',
                    v_order.base_amount_usd
                );

                UPDATE public.ubii_payments
                   SET binance_order_id = v_order.id
                 WHERE reference_number = v_order.merchant_trade_no;
            END IF;

            IF v_order.igtf_amount_usd > 0 THEN
                SELECT t.id INTO v_igtf_tx_id FROM public.ubii_transactions t
                 WHERE t.profile_id = v_order.profile_id
                   AND t.type = 'fee'
                   AND t.description LIKE '%' || v_order.merchant_trade_no || '%'
                 LIMIT 1;

                IF v_igtf_tx_id IS NULL THEN
                    INSERT INTO public.ubii_transactions (
                        profile_id, type, title, description, amount, positive, created_at
                    ) VALUES (
                        v_order.profile_id,
                        'fee',
                        'IGTF (3%) - Pago de cuota Binance Pay',
                        'Impuesto a las Grandes Transacciones Financieras sobre ' || v_order.amount || ' USDT (Ref: '
                            || v_order.merchant_trade_no || ')',
                        v_order.igtf_amount_usd,
                        FALSE,
                        NOW()
                    );
                END IF;
            END IF;
        END IF;

        RETURN jsonb_build_object(
            'success', TRUE,
            'idempotent', FALSE,
            'merchantTradeNo', v_order.merchant_trade_no,
            'orderType', v_order.order_type,
            'amount', v_order.amount,
            'baseAmountUSD', v_order.base_amount_usd,
            'igtfAmountUSD', v_order.igtf_amount_usd,
            'status', 'PAID',
            'repayResult', v_repay_result
        );
    ELSE
        UPDATE public.ubii_binance_orders
           SET status = CASE
                    WHEN v_norm_status IN ('EXPIRED', 'CANCELED', 'CANCELLED', 'PAY_CLOSED') THEN 'EXPIRED'
                    ELSE 'ERROR'
                END,
               failure_reason = 'Estado notificado por Binance: ' || v_norm_status,
               webhook_payload = COALESCE(p_webhook_payload, '{}'::jsonb),
               updated_at = NOW()
         WHERE id = v_order.id;

        RETURN jsonb_build_object(
            'success', FALSE,
            'merchantTradeNo', v_order.merchant_trade_no,
            'status', v_norm_status,
            'message', 'La orden no fue completada (' || v_norm_status || ').'
        );
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.process_binance_payment(VARCHAR, VARCHAR, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_binance_payment(VARCHAR, VARCHAR, JSONB) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 6. P2P y QR: operan sobre wallet_balance y exigen kyc_status = 'approved'
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.transfer_ubii_balance(
    p_sender_profile_id uuid,
    p_recipient_identifier character varying,
    p_amount_usd numeric,
    p_note text DEFAULT NULL::text,
    p_idempotency_key character varying DEFAULT NULL::character varying
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public
    AS $$
DECLARE
    v_sender RECORD;
    v_recipient RECORD;
    v_sender_line RECORD;
    v_recipient_line RECORD;
    v_transfer_limits JSONB;
    v_min_limit NUMERIC := 1.00;
    v_max_limit NUMERIC := 100.00;
    v_fee NUMERIC := 0.00;
    v_total_debit NUMERIC;
    v_bcv_rate NUMERIC;
    v_amount_ves NUMERIC;
    v_transfer_number VARCHAR(35);
    v_transfer_id UUID;
    v_existing_transfer RECORD;
    v_clean_id VARCHAR(120);
BEGIN
    IF p_sender_profile_id IS NULL THEN
        RAISE EXCEPTION 'El perfil del remitente es requerido.';
    END IF;

    IF p_recipient_identifier IS NULL OR TRIM(p_recipient_identifier) = '' THEN
        RAISE EXCEPTION 'Debes especificar el destinatario (Cédula, Teléfono o Correo).';
    END IF;

    IF p_amount_usd IS NULL OR p_amount_usd <= 0 THEN
        RAISE EXCEPTION 'El monto a transferir debe ser mayor a cero.';
    END IF;

    IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) <> '' THEN
        SELECT * INTO v_existing_transfer
        FROM public.ubii_transfers
        WHERE idempotency_key = TRIM(p_idempotency_key);

        IF v_existing_transfer.id IS NOT NULL THEN
            RETURN jsonb_build_object(
                'success', true,
                'idempotent', true,
                'transferId', v_existing_transfer.id,
                'transferNumber', v_existing_transfer.transfer_number,
                'amountUsd', v_existing_transfer.amount_usd,
                'amountVes', v_existing_transfer.amount_ves,
                'bcvRate', v_existing_transfer.bcv_rate,
                'status', v_existing_transfer.status,
                'createdAt', v_existing_transfer.created_at
            );
        END IF;
    END IF;

    SELECT * INTO v_sender FROM public.ubii_profiles WHERE id = p_sender_profile_id;
    IF v_sender.id IS NULL THEN
        RAISE EXCEPTION 'Perfil de remitente no encontrado.';
    END IF;

    IF v_sender.kyc_status <> 'approved' THEN
        RAISE EXCEPTION 'Tu identidad KYC debe estar aprobada para realizar transferencias.';
    END IF;

    v_clean_id := TRIM(p_recipient_identifier);
    SELECT * INTO v_recipient
    FROM public.ubii_profiles
    WHERE id::text = v_clean_id
       OR LOWER(email) = LOWER(v_clean_id)
       OR public.normalize_ubii_phone(phone) = public.normalize_ubii_phone(v_clean_id)
       OR public.normalize_ubii_cedula(cedula_number) = public.normalize_ubii_cedula(v_clean_id)
       OR UPPER(cedula_type || '-' || cedula_number) = UPPER(v_clean_id)
    LIMIT 1;

    IF v_recipient.id IS NULL THEN
        RAISE EXCEPTION 'Destinatario no encontrado. Verifica la Cédula, Teléfono o Correo.';
    END IF;

    IF v_recipient.id = v_sender.id THEN
        RAISE EXCEPTION 'No puedes transferir saldo a tu propia cuenta.';
    END IF;

    IF v_recipient.kyc_status <> 'approved' THEN
        RAISE EXCEPTION 'El destinatario debe tener KYC aprobado para recibir fondos.';
    END IF;

    IF v_sender.id < v_recipient.id THEN
        SELECT * INTO v_sender_line FROM public.ubii_credit_lines WHERE profile_id = v_sender.id FOR UPDATE;
        SELECT * INTO v_recipient_line FROM public.ubii_credit_lines WHERE profile_id = v_recipient.id FOR UPDATE;
    ELSE
        SELECT * INTO v_recipient_line FROM public.ubii_credit_lines WHERE profile_id = v_recipient.id FOR UPDATE;
        SELECT * INTO v_sender_line FROM public.ubii_credit_lines WHERE profile_id = v_sender.id FOR UPDATE;
    END IF;

    IF v_sender_line.id IS NULL OR v_sender_line.status != 'active' THEN
        RAISE EXCEPTION 'Tu línea o billetera está inactiva o suspendida.';
    END IF;

    IF v_recipient_line.id IS NULL OR v_recipient_line.status != 'active' THEN
        RAISE EXCEPTION 'La cuenta del destinatario no se encuentra activa.';
    END IF;

    SELECT payload INTO v_transfer_limits FROM public.ubii_lending_rules WHERE id = 'transfer_limits';
    IF v_transfer_limits IS NULL THEN
        v_transfer_limits := public.get_system_setting('transfer_limits');
    END IF;
    v_min_limit := COALESCE((v_transfer_limits->>'min_transfer')::numeric, 1.00);
    v_max_limit := COALESCE((v_transfer_limits->>v_sender_line.tier)::numeric, 100.00);

    IF p_amount_usd < v_min_limit THEN
        RAISE EXCEPTION 'El monto mínimo de transferencia es de $% USD.', v_min_limit;
    END IF;

    IF p_amount_usd > v_max_limit THEN
        RAISE EXCEPTION 'El monto máximo para tu nivel (%) es de $% USD por operación.', UPPER(v_sender_line.tier), v_max_limit;
    END IF;

    v_total_debit := p_amount_usd + v_fee;

    IF v_sender_line.wallet_balance < v_total_debit THEN
        RAISE EXCEPTION 'Saldo disponible en billetera insuficiente ($% USD). Requerido: $% USD.',
            v_sender_line.wallet_balance, v_total_debit;
    END IF;

    v_bcv_rate := public.get_bcv_rate();
    v_amount_ves := ROUND(p_amount_usd * v_bcv_rate, 2);
    v_transfer_number := 'TRF-' || to_char(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(random() * 1000000)::TEXT, 6, '0');

    UPDATE public.ubii_credit_lines
    SET wallet_balance = wallet_balance - v_total_debit,
        updated_at = NOW()
    WHERE id = v_sender_line.id;

    UPDATE public.ubii_credit_lines
    SET wallet_balance = wallet_balance + p_amount_usd,
        updated_at = NOW()
    WHERE id = v_recipient_line.id;

    INSERT INTO public.ubii_transfers (
        transfer_number, sender_id, recipient_id, amount_usd, amount_ves,
        bcv_rate, fee_usd, note, status, idempotency_key, created_at
    ) VALUES (
        v_transfer_number, v_sender.id, v_recipient.id, p_amount_usd, v_amount_ves,
        v_bcv_rate, v_fee, p_note, 'completed', NULLIF(TRIM(p_idempotency_key), ''), NOW()
    ) RETURNING id INTO v_transfer_id;

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        v_sender.id, 'transfer_sent',
        'Transferencia a ' || v_recipient.full_name,
        'Transferencia P2P a ' || v_recipient.full_name || ' (' || v_recipient.cedula_type || '-' || v_recipient.cedula_number || ')' ||
            CASE WHEN p_note IS NOT NULL AND TRIM(p_note) != '' THEN ' - Motivo: ' || p_note ELSE '' END,
        v_total_debit, false, NOW()
    );

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        v_recipient.id, 'transfer_received',
        'Transferencia recibida de ' || v_sender.full_name,
        'Recibiste $' || p_amount_usd || ' USD de ' || v_sender.full_name ||
            CASE WHEN p_note IS NOT NULL AND TRIM(p_note) != '' THEN ' - ' || p_note ELSE '' END,
        p_amount_usd, true, NOW()
    );

    PERFORM public.create_ubii_notification(
        v_sender.id,
        'Transferencia P2P Enviada',
        'Enviaste $' || p_amount_usd || ' USD (Bs. ' || v_amount_ves || ') a ' || v_recipient.full_name || '. Ref: ' || v_transfer_number,
        'transfer',
        jsonb_build_object('transferId', v_transfer_id, 'transferNumber', v_transfer_number, 'amountUsd', p_amount_usd)
    );

    PERFORM public.create_ubii_notification(
        v_recipient.id,
        '¡Recibiste $' || p_amount_usd || ' USD!',
        v_sender.full_name || ' te transfirió $' || p_amount_usd || ' USD (Bs. ' || v_amount_ves || ') a tu billetera Ubii.',
        'transfer',
        jsonb_build_object('transferId', v_transfer_id, 'transferNumber', v_transfer_number, 'amountUsd', p_amount_usd)
    );

    PERFORM public.log_ubii_audit(
        'P2P_TRANSFER', 'transaction', v_sender.id, v_recipient.id,
        'ubii_transfers', v_transfer_id, NULL,
        jsonb_build_object('amount_usd', p_amount_usd, 'transfer_number', v_transfer_number)
    );

    RETURN jsonb_build_object(
        'success', true,
        'idempotent', false,
        'transferId', v_transfer_id,
        'transferNumber', v_transfer_number,
        'amountUsd', p_amount_usd,
        'amountVes', v_amount_ves,
        'bcvRate', v_bcv_rate,
        'feeUsd', v_fee,
        'sender', jsonb_build_object('id', v_sender.id, 'name', v_sender.full_name),
        'recipient', jsonb_build_object('id', v_recipient.id, 'name', v_recipient.full_name, 'ci', v_recipient.cedula_type || '-' || v_recipient.cedula_number),
        'newAvailableLimit', v_sender_line.available_limit,
        'newWalletBalance', (v_sender_line.wallet_balance - v_total_debit),
        'createdAt', NOW()
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.fulfill_ubii_payment_request(p_request_id uuid, p_payer_profile_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public
    AS $_$
DECLARE
    v_req RECORD;
    v_payer RECORD;
    v_payee RECORD;
    v_payer_line RECORD;
    v_payee_line RECORD;
BEGIN
    SELECT * INTO v_req
    FROM public.ubii_payment_requests
    WHERE id = p_request_id
    FOR UPDATE;

    IF v_req.id IS NULL THEN
        RAISE EXCEPTION 'Solicitud de cobro no encontrada.';
    END IF;

    IF v_req.status = 'paid' THEN
        RAISE EXCEPTION 'Esta solicitud de cobro ya fue pagada con anterioridad.';
    END IF;

    IF v_req.status != 'pending' THEN
        RAISE EXCEPTION 'Esta solicitud de cobro no está activa (estado: %).', v_req.status;
    END IF;

    IF v_req.expires_at < NOW() THEN
        UPDATE public.ubii_payment_requests SET status = 'expired' WHERE id = v_req.id;
        RAISE EXCEPTION 'La solicitud de cobro ha expirado.';
    END IF;

    IF v_req.profile_id = p_payer_profile_id THEN
        RAISE EXCEPTION 'No puedes pagar tu propia solicitud de cobro.';
    END IF;

    SELECT * INTO v_payer FROM public.ubii_profiles WHERE id = p_payer_profile_id;
    SELECT * INTO v_payee FROM public.ubii_profiles WHERE id = v_req.profile_id;

    IF v_payer.id IS NULL OR v_payee.id IS NULL THEN
        RAISE EXCEPTION 'Perfiles de usuario inválidos.';
    END IF;

    IF v_payer.kyc_status <> 'approved' OR v_payee.kyc_status <> 'approved' THEN
        RAISE EXCEPTION 'Tanto el pagador como el beneficiario deben tener KYC aprobado.';
    END IF;

    IF v_payer.id < v_payee.id THEN
        SELECT * INTO v_payer_line FROM public.ubii_credit_lines WHERE profile_id = v_payer.id FOR UPDATE;
        SELECT * INTO v_payee_line FROM public.ubii_credit_lines WHERE profile_id = v_payee.id FOR UPDATE;
    ELSE
        SELECT * INTO v_payee_line FROM public.ubii_credit_lines WHERE profile_id = v_payee.id FOR UPDATE;
        SELECT * INTO v_payer_line FROM public.ubii_credit_lines WHERE profile_id = v_payer.id FOR UPDATE;
    END IF;

    IF v_payer_line.status != 'active' OR v_payee_line.status != 'active' THEN
        RAISE EXCEPTION 'Uno de los usuarios posee la cuenta inactiva o suspendida.';
    END IF;

    IF v_payer_line.wallet_balance < v_req.amount_usd THEN
        RAISE EXCEPTION 'Saldo en billetera insuficiente ($% USD). Requerido: $% USD.', v_payer_line.wallet_balance, v_req.amount_usd;
    END IF;

    UPDATE public.ubii_credit_lines
    SET wallet_balance = wallet_balance - v_req.amount_usd,
        updated_at = NOW()
    WHERE id = v_payer_line.id;

    UPDATE public.ubii_credit_lines
    SET wallet_balance = wallet_balance + v_req.amount_usd,
        updated_at = NOW()
    WHERE id = v_payee_line.id;

    UPDATE public.ubii_payment_requests
    SET status = 'paid',
        payer_id = v_payer.id,
        paid_at = NOW()
    WHERE id = v_req.id;

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        v_payer.id, 'payment_request_paid',
        'Pago por QR a ' || v_payee.full_name,
        'Pago de cobro QR #' || v_req.request_number || ' - ' || v_req.concept,
        v_req.amount_usd, false, NOW()
    );

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        v_payee.id, 'payment_request_received',
        'Cobro recibido de ' || v_payer.full_name,
        'Cobro mediante QR #' || v_req.request_number || ' pagado por ' || v_payer.full_name,
        v_req.amount_usd, true, NOW()
    );

    PERFORM public.create_ubii_notification(
        v_payer.id,
        'Pago de QR Realizado',
        'Pagaste $' || v_req.amount_usd || ' USD a ' || v_payee.full_name || ' (' || v_req.concept || ').',
        'payment',
        jsonb_build_object('requestId', v_req.id, 'requestNumber', v_req.request_number)
    );

    PERFORM public.create_ubii_notification(
        v_payee.id,
        '¡Cobro QR Pagado!',
        v_payer.full_name || ' ha pagado tu solicitud de cobro por $' || v_req.amount_usd || ' USD.',
        'payment',
        jsonb_build_object('requestId', v_req.id, 'requestNumber', v_req.request_number)
    );

    PERFORM public.log_ubii_audit(
        'FULFILL_PAYMENT_REQUEST', 'transaction', v_payer.id, v_payee.id,
        'ubii_payment_requests', v_req.id, NULL,
        jsonb_build_object('amount_usd', v_req.amount_usd, 'status', 'paid')
    );

    RETURN jsonb_build_object(
        'success', true,
        'requestId', v_req.id,
        'requestNumber', v_req.request_number,
        'amountUsd', v_req.amount_usd,
        'recipient', jsonb_build_object('id', v_payee.id, 'name', v_payee.full_name),
        'paidAt', NOW()
    );
END;
$_$;

REVOKE ALL ON FUNCTION public.transfer_ubii_balance(UUID, VARCHAR, NUMERIC, TEXT, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_ubii_balance(UUID, VARCHAR, NUMERIC, TEXT, VARCHAR) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.fulfill_ubii_payment_request(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfill_ubii_payment_request(UUID, UUID) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.create_ubii_payment_request(UUID, NUMERIC, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_ubii_payment_request(UUID, NUMERIC, TEXT, INTEGER) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 7. Originacion: validar termWeeks, tasa >= 0, tier_limits, rol staff y KYC
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.calculate_ubii_loan_terms(
    p_profile_id UUID,
    p_amount     NUMERIC,
    p_term_weeks INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tier            VARCHAR(20) := 'bronce';
    v_rate            NUMERIC := 0;
    v_weeks_per_month NUMERIC := 4;
    v_min_weeks       INTEGER := 1;
    v_max_weeks       INTEGER := 52;
    v_months          NUMERIC := 0;
    v_interest        NUMERIC := 0;
    v_total           NUMERIC := 0;
    v_weekly          NUMERIC := 0;
    v_remaining       NUMERIC := 0;
    v_installments    JSONB := '[]'::jsonb;
    v_rules           JSONB;
    i                 INT;
    v_due             DATE;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a cero.';
    END IF;

    SELECT cl.tier INTO v_tier
      FROM public.ubii_credit_lines cl
     WHERE cl.profile_id = p_profile_id;

    IF v_tier IS NULL THEN
        v_tier := 'bronce';
    END IF;

    SELECT payload INTO v_rules
      FROM public.ubii_lending_rules
     WHERE id = 'tier_interest';

    IF v_rules IS NOT NULL THEN
        v_rate := COALESCE((v_rules ->> v_tier)::NUMERIC, 0);
    END IF;

    IF v_rate < 0 THEN
        RAISE EXCEPTION 'Regla de tasa de interes invalida (%).', v_rate;
    END IF;

    SELECT payload INTO v_rules
      FROM public.ubii_lending_rules
     WHERE id = 'term_limits';

    IF v_rules IS NOT NULL THEN
        v_weeks_per_month := COALESCE((v_rules ->> 'weeks_per_month')::NUMERIC, 4);
        v_min_weeks := COALESCE((v_rules ->> 'min_weeks')::INTEGER, 1);
        v_max_weeks := COALESCE((v_rules ->> 'max_weeks')::INTEGER, 52);
    END IF;

    IF p_term_weeks IS NULL OR p_term_weeks < v_min_weeks OR p_term_weeks > v_max_weeks THEN
        RAISE EXCEPTION 'El plazo debe estar entre % y % semanas.', v_min_weeks, v_max_weeks
            USING ERRCODE = '22023';
    END IF;

    v_months   := p_term_weeks::NUMERIC / v_weeks_per_month;
    v_interest := ROUND(p_amount * v_rate * v_months, 2);
    v_total    := ROUND(p_amount + v_interest, 2);
    v_weekly   := ROUND(v_total / p_term_weeks, 2);

    v_remaining := v_total;
    FOR i IN 1..p_term_weeks LOOP
        v_due := CURRENT_DATE + (i * 7);

        IF i = p_term_weeks THEN
            v_installments := v_installments || jsonb_build_array(
                jsonb_build_object(
                    'number',  i,
                    'dueDate', v_due::TEXT,
                    'amount',  v_remaining
                )
            );
        ELSE
            v_installments := v_installments || jsonb_build_array(
                jsonb_build_object(
                    'number',  i,
                    'dueDate', v_due::TEXT,
                    'amount',  v_weekly
                )
            );
            v_remaining := ROUND(v_remaining - v_weekly, 2);
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'tier',             v_tier,
        'interestRate',     v_rate,
        'interestPeriod',   'monthly',
        'months',           v_months,
        'principal',        ROUND(p_amount, 2),
        'totalInterest',    v_interest,
        'totalAmount',      v_total,
        'weeklyInstallment',v_weekly,
        'termWeeks',        p_term_weeks,
        'installments',     v_installments
    );
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_ubii_loan_terms(UUID, NUMERIC, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_ubii_loan_terms(UUID, NUMERIC, INTEGER) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.resolve_ubii_default_staff() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_ubii_default_staff() TO service_role, postgres;

DROP FUNCTION IF EXISTS public.request_ubii_loan(UUID, NUMERIC, INTEGER, UUID, VARCHAR, VARCHAR, VARCHAR);

CREATE FUNCTION public.request_ubii_loan(
    p_profile_id            UUID,
    p_amount                NUMERIC,
    p_term_weeks            INTEGER DEFAULT 4,
    p_bank_account_id       UUID DEFAULT NULL,
    p_disbursement_method   VARCHAR DEFAULT 'pago_movil',
    p_disbursement_bank     VARCHAR DEFAULT NULL,
    p_disbursement_phone    VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile       RECORD;
    v_credit_line   RECORD;
    v_bank_account  RECORD;
    v_loan_id       UUID;
    v_loan_number   VARCHAR(30);
    v_disbursement_ref VARCHAR(50);
    v_due_date      DATE;
    v_selected_bank_code VARCHAR(10);
    v_selected_phone     VARCHAR(20);
    v_selected_acc_num   VARCHAR(30);
    v_selected_method    VARCHAR(30);
    v_plan          JSONB;
    v_installments  JSONB;
    v_tier_rules    JSONB;
    v_tier_max      NUMERIC;
    v_term_weeks    INTEGER;
    v_caller        UUID;
    v_staff_id      UUID;
    i               INT;
    v_result        JSONB;
BEGIN
    v_caller := public.ubii_caller_id();

    IF v_caller IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.ubii_profiles
         WHERE id = p_profile_id AND auth_user_id = v_caller
    ) THEN
        RAISE EXCEPTION
            'Acceso denegado: el perfil indicado no pertenece a la sesion activa.'
            USING ERRCODE = '42501';
    END IF;

    IF p_amount IS NULL OR p_amount < 1.00 THEN
        RAISE EXCEPTION 'El monto minimo del credito es $1.00 USD.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_profile FROM public.ubii_profiles WHERE id = p_profile_id FOR UPDATE;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    IF v_profile.kyc_status <> 'approved' THEN
        RAISE EXCEPTION 'Tu identidad KYC debe estar aprobada por la Mesa de Control antes de solicitar un desembolso.';
    END IF;

    IF p_bank_account_id IS NOT NULL THEN
        SELECT * INTO v_bank_account
          FROM public.ubii_bank_accounts
         WHERE id = p_bank_account_id AND profile_id = p_profile_id;
    ELSE
        SELECT * INTO v_bank_account
          FROM public.ubii_bank_accounts
         WHERE profile_id = p_profile_id
         ORDER BY is_default DESC, created_at DESC
         LIMIT 1;
    END IF;

    IF v_bank_account.id IS NULL THEN
        RAISE EXCEPTION 'Debes registrar al menos una cuenta bancaria o destino de Pago Movil a tu nombre antes de solicitar un credito.';
    END IF;

    v_selected_bank_code := v_bank_account.bank_code;
    v_selected_phone     := v_bank_account.phone;
    v_selected_acc_num   := v_bank_account.account_number;
    v_selected_method    := v_bank_account.account_type;

    SELECT * INTO v_credit_line
      FROM public.ubii_credit_lines
     WHERE profile_id = p_profile_id
     FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Linea de credito no encontrada.';
    END IF;

    IF v_credit_line.status <> 'active' THEN
        RAISE EXCEPTION 'La linea de credito esta suspendida o inactiva.';
    END IF;

    SELECT payload INTO v_tier_rules FROM public.ubii_lending_rules WHERE id = 'tier_limits';
    v_tier_max := COALESCE((v_tier_rules -> v_credit_line.tier ->> 'max_amount')::NUMERIC, v_credit_line.total_limit);

    IF p_amount > v_tier_max THEN
        RAISE EXCEPTION 'El monto solicitado ($%) supera el tope maximo del nivel % ($%).',
            p_amount, UPPER(v_credit_line.tier), v_tier_max;
    END IF;

    IF v_credit_line.available_limit < p_amount THEN
        RAISE EXCEPTION 'Monto solicitado ($%) excede tu credito disponible ($%).', p_amount, v_credit_line.available_limit;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ubii_loans
         WHERE profile_id = p_profile_id AND status IN ('active', 'overdue')
    ) THEN
        RAISE EXCEPTION 'Ya posees un prestamo activo en curso. Cancela tus cuotas pendientes para solicitar otro.';
    END IF;

    v_plan := public.calculate_ubii_loan_terms(p_profile_id, p_amount, p_term_weeks);
    v_term_weeks := (v_plan ->> 'termWeeks')::INTEGER;

    v_loan_number     := 'UBI-' || TO_CHAR(NOW(), 'YYMM') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');
    v_disbursement_ref := 'TRANSF-' || TO_CHAR(NOW(), 'YYMMDD') || '-' || LPAD(FLOOR(RANDOM() * 1000000)::TEXT, 6, '0');
    v_staff_id := public.resolve_ubii_default_staff();

    INSERT INTO public.ubii_loans (
        loan_number, profile_id, amount, interest_rate, platform_fee,
        total_amount, remaining_amount, term_weeks,
        disbursement_method, disbursement_bank, disbursement_phone,
        disbursement_account_number, disbursement_reference,
        bank_account_id, status, staff_id, assigned_by, disbursed_at
    ) VALUES (
        v_loan_number, p_profile_id, p_amount,
        (v_plan ->> 'interestRate')::NUMERIC, 0.00,
        (v_plan ->> 'totalAmount')::NUMERIC,
        (v_plan ->> 'totalAmount')::NUMERIC,
        v_term_weeks,
        v_selected_method, v_selected_bank_code, v_selected_phone,
        v_selected_acc_num, v_disbursement_ref,
        v_bank_account.id, 'active', v_staff_id, v_staff_id, NOW()
    ) RETURNING id INTO v_loan_id;

    FOR i IN 1..v_term_weeks LOOP
        v_due_date := CURRENT_DATE + (i * 7);

        SELECT elem INTO v_installments
          FROM jsonb_array_elements(v_plan -> 'installments') WITH ORDINALITY AS t(elem, ord)
         WHERE t.ord = i;

        INSERT INTO public.ubii_installments (
            loan_id, installment_number, total_installments,
            due_date, amount, amount_paid, amount_due, status
        ) VALUES (
            v_loan_id, i, v_term_weeks, v_due_date,
            (v_installments ->> 'amount')::NUMERIC, 0.00,
            (v_installments ->> 'amount')::NUMERIC,
            CASE WHEN i = 1 THEN 'due_soon' ELSE 'pending' END
        );
    END LOOP;

    UPDATE public.ubii_credit_lines
       SET available_limit    = available_limit - p_amount,
           active_loan_amount = active_loan_amount + p_amount,
           updated_at         = NOW()
     WHERE id = v_credit_line.id;

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive
    ) VALUES (
        p_profile_id, 'disbursement', 'Desembolso Liquidado',
        'Liquidado a ' || v_bank_account.bank_name || ' (Ref: ' || v_disbursement_ref || ')',
        p_amount, true
    );

    INSERT INTO public.ubii_audit_logs (
        action, category, target_profile_id, entity_type, metadata
    ) VALUES (
        'LOAN_DISBURSED', 'financial', p_profile_id, 'Loan',
        jsonb_build_object(
            'loanId', v_loan_id, 'loanNumber', v_loan_number, 'amount', p_amount,
            'interestRate', v_plan -> 'interestRate', 'totalAmount', v_plan -> 'totalAmount',
            'bankName', v_bank_account.bank_name, 'bankCode', v_bank_account.bank_code,
            'disbursementRef', v_disbursement_ref, 'method', v_selected_method, 'staffId', v_staff_id
        )
    );

    PERFORM public.create_ubii_notification(
        p_profile_id,
        '¡Desembolso Liquidado en tu Banco!',
        'Transferimos $' || p_amount || ' a tu cuenta ' || v_bank_account.bank_name || '. Ref: ' || v_disbursement_ref,
        'loan',
        jsonb_build_object('loanId', v_loan_id, 'disbursementRef', v_disbursement_ref, 'bankName', v_bank_account.bank_name)
    );

    SELECT jsonb_build_object(
        'success',           true,
        'loanId',            v_loan_id,
        'loanNumber',        v_loan_number,
        'amount',            p_amount,
        'interestRate',      v_plan -> 'interestRate',
        'totalAmount',       v_plan -> 'totalAmount',
        'totalInterest',     v_plan -> 'totalInterest',
        'weeklyInstallment', v_plan -> 'weeklyInstallment',
        'termWeeks',         v_term_weeks,
        'bankName',          v_bank_account.bank_name,
        'bankCode',          v_bank_account.bank_code,
        'disbursementRef',   v_disbursement_ref,
        'accountHolder',     v_bank_account.account_holder_name,
        'method',            v_selected_method
    ) INTO v_result;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.request_ubii_loan(UUID, NUMERIC, INTEGER, UUID, VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_ubii_loan(UUID, NUMERIC, INTEGER, UUID, VARCHAR, VARCHAR, VARCHAR) TO service_role, postgres;

CREATE OR REPLACE FUNCTION public.request_ubii_loan_staff(
    p_profile_id            UUID,
    p_amount                NUMERIC,
    p_term_weeks            INTEGER,
    p_bank_account_id       UUID,
    p_disbursement_method   VARCHAR DEFAULT 'pago_movil',
    p_disbursement_bank     VARCHAR DEFAULT '0102',
    p_staff_id              UUID DEFAULT NULL,
    p_assigned_by           UUID DEFAULT NULL,
    p_channel               VARCHAR DEFAULT 'pago_movil',
    p_idempotency_key       VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile      RECORD;
    v_credit_line  RECORD;
    v_loan_id      UUID;
    v_loan_number  VARCHAR(30);
    v_bank         RECORD;
    v_due_date     DATE;
    v_result       JSONB;
    v_plan         JSONB;
    v_installments JSONB;
    v_tier_rules   JSONB;
    v_tier_max     NUMERIC;
    v_term_weeks   INTEGER;
    v_caller       UUID;
    v_caller_staff RECORD;
    v_staff        RECORD;
    i              INT;
BEGIN
    v_caller := public.ubii_caller_id();

    IF v_caller IS NOT NULL THEN
        SELECT * INTO v_caller_staff
          FROM public.ubii_staff
         WHERE auth_user_id = v_caller AND status = 'active'
         LIMIT 1;

        IF v_caller_staff.id IS NULL THEN
            RAISE EXCEPTION
                'Acceso denegado: la operacion requiere una sesion de personal.'
                USING ERRCODE = '42501';
        END IF;

        IF p_staff_id IS NOT NULL
           AND p_staff_id <> v_caller_staff.id
           AND v_caller_staff.role NOT IN ('supervisor', 'admin') THEN
            RAISE EXCEPTION
                'Acceso denegado: no puede imputar creditos a otro prestamista.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF p_staff_id IS NOT NULL THEN
        SELECT * INTO v_staff FROM public.ubii_staff WHERE id = p_staff_id AND status = 'active';
        IF v_staff.id IS NULL OR v_staff.role NOT IN ('analyst', 'supervisor', 'admin') THEN
            RAISE EXCEPTION 'Acceso denegado: el rol del personal no esta autorizado para originar creditos.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) <> '' THEN
        SELECT id INTO v_loan_id
          FROM public.ubii_loans
         WHERE idempotency_key = TRIM(p_idempotency_key);

        IF v_loan_id IS NOT NULL THEN
            SELECT loan_number INTO v_loan_number
              FROM public.ubii_loans WHERE id = v_loan_id;
            RETURN jsonb_build_object(
                'success',    true,
                'idempotent', true,
                'loanId',     v_loan_id,
                'loanNumber', v_loan_number
            );
        END IF;
    END IF;

    IF p_amount IS NULL OR p_amount < 1.00 THEN
        RAISE EXCEPTION 'El monto minimo del credito es $1.00 USD.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_profile FROM public.ubii_profiles WHERE id = p_profile_id FOR UPDATE;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Prestatario no encontrado.';
    END IF;
    IF v_profile.kyc_status <> 'approved' THEN
        RAISE EXCEPTION 'El prestatario no tiene la identidad KYC aprobada.';
    END IF;

    SELECT * INTO v_credit_line
      FROM public.ubii_credit_lines
     WHERE profile_id = p_profile_id
     FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Linea de credito no encontrada.';
    END IF;

    IF v_credit_line.status <> 'active' THEN
        RAISE EXCEPTION 'La linea de credito esta %.', v_credit_line.status;
    END IF;

    SELECT payload INTO v_tier_rules FROM public.ubii_lending_rules WHERE id = 'tier_limits';
    v_tier_max := COALESCE((v_tier_rules -> v_credit_line.tier ->> 'max_amount')::NUMERIC, v_credit_line.total_limit);

    IF p_amount > v_tier_max THEN
        RAISE EXCEPTION 'El monto ($%) supera el maximo del nivel % ($%).',
            p_amount, UPPER(v_credit_line.tier), v_tier_max;
    END IF;

    IF v_credit_line.available_limit < p_amount THEN
        RAISE EXCEPTION 'Monto solicitado ($%) excede el credito disponible ($%).',
            p_amount, v_credit_line.available_limit;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ubii_loans
         WHERE profile_id = p_profile_id AND status IN ('active','overdue')
    ) THEN
        RAISE EXCEPTION 'El prestatario ya tiene un credito en curso.';
    END IF;

    SELECT * INTO v_bank
      FROM public.ubii_bank_accounts
     WHERE id = p_bank_account_id AND profile_id = p_profile_id;

    IF v_bank.id IS NULL THEN
        RAISE EXCEPTION 'La cuenta bancaria de desembolso no pertenece al prestatario.';
    END IF;

    v_plan := public.calculate_ubii_loan_terms(p_profile_id, p_amount, p_term_weeks);
    v_term_weeks := (v_plan ->> 'termWeeks')::INTEGER;

    v_loan_number := 'UBI-' || TO_CHAR(NOW(), 'YYMM') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');

    INSERT INTO public.ubii_loans (
        loan_number, profile_id, amount, interest_rate, platform_fee,
        total_amount, remaining_amount, term_weeks,
        disbursement_method, disbursement_bank, disbursement_phone,
        status, idempotency_key, staff_id, assigned_by,
        disbursed_at, disbursement_channel, bank_account_id,
        disbursement_account_number, disbursement_reference
    ) VALUES (
        v_loan_number, p_profile_id, p_amount,
        (v_plan ->> 'interestRate')::NUMERIC, 0.00,
        (v_plan ->> 'totalAmount')::NUMERIC,
        (v_plan ->> 'totalAmount')::NUMERIC, v_term_weeks,
        p_disbursement_method, p_disbursement_bank, v_bank.phone,
        'active', p_idempotency_key,
        COALESCE(p_staff_id, public.resolve_ubii_default_staff()),
        COALESCE(p_assigned_by, p_staff_id),
        NOW(), p_channel, v_bank.id,
        v_bank.account_number, NULL
    )
    RETURNING id INTO v_loan_id;

    FOR i IN 1..v_term_weeks LOOP
        v_due_date := CURRENT_DATE + (i * 7);

        SELECT elem INTO v_installments
          FROM jsonb_array_elements(v_plan -> 'installments') WITH ORDINALITY AS t(elem, ord)
         WHERE t.ord = i;

        INSERT INTO public.ubii_installments (
            loan_id, installment_number, total_installments,
            due_date, amount, amount_paid, amount_due, status
        ) VALUES (
            v_loan_id, i, v_term_weeks, v_due_date,
            (v_installments ->> 'amount')::NUMERIC, 0.00,
            (v_installments ->> 'amount')::NUMERIC,
            CASE WHEN i = 1 THEN 'due_soon' ELSE 'pending' END
        );
    END LOOP;

    UPDATE public.ubii_credit_lines
       SET available_limit    = available_limit - p_amount,
           active_loan_amount = active_loan_amount + p_amount,
           updated_at         = NOW()
     WHERE id = v_credit_line.id;

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive
    ) VALUES (
        p_profile_id, 'disbursement', 'Desembolso Otorgado',
        'Credito ' || v_loan_number || ' - ' || p_disbursement_method, p_amount, TRUE
    );

    SELECT jsonb_build_object(
        'success',           TRUE,
        'loanId',            v_loan_id,
        'loanNumber',        v_loan_number,
        'amount',            p_amount,
        'totalAmount',       v_plan -> 'totalAmount',
        'totalInterest',     v_plan -> 'totalInterest',
        'interestRate',      v_plan -> 'interestRate',
        'termWeeks',         v_term_weeks,
        'weeklyInstallment', v_plan -> 'weeklyInstallment'
    ) INTO v_result;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.request_ubii_loan_staff(UUID, NUMERIC, INTEGER, UUID, VARCHAR, VARCHAR, UUID, UUID, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_ubii_loan_staff(UUID, NUMERIC, INTEGER, UUID, VARCHAR, VARCHAR, UUID, UUID, VARCHAR, VARCHAR) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 8. reject_ubii_payment atomica y daily_cash_limit en cobranza en campo
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.reject_ubii_payment(UUID, VARCHAR, UUID, VARCHAR, TEXT);

CREATE FUNCTION public.reject_ubii_payment(
    p_payment_id UUID,
    p_reason VARCHAR DEFAULT 'Referencia no encontrada en estado de cuenta bancario',
    p_reviewer_id UUID DEFAULT NULL,
    p_ip_address VARCHAR DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_payment RECORD;
BEGIN
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'p_payment_id es obligatorio.';
    END IF;

    SELECT * INTO v_payment
      FROM public.ubii_payments
     WHERE id = p_payment_id
     FOR UPDATE;

    IF v_payment.id IS NULL THEN
        RAISE EXCEPTION 'Pago no encontrado para rechazar.';
    END IF;

    IF v_payment.status NOT IN ('pending_review', 'pending_verification') THEN
        RAISE EXCEPTION
            'Solo se pueden rechazar pagos en estado pendiente de revision (estado actual: %).',
            v_payment.status
            USING ERRCODE = '22023';
    END IF;

    UPDATE public.ubii_payments
       SET status = 'rejected',
           updated_at = NOW()
     WHERE id = p_payment_id;

    IF v_payment.installment_id IS NOT NULL THEN
        UPDATE public.ubii_installments
           SET status = CASE
                   WHEN due_date < CURRENT_DATE THEN 'overdue'
                   ELSE 'due_soon'
               END
         WHERE id = v_payment.installment_id
           AND status = 'pending_review';
    END IF;

    PERFORM public.log_ubii_audit(
        'REJECT_PAYMENT',
        'payments',
        p_reviewer_id,
        v_payment.profile_id,
        'ubii_payments',
        p_payment_id,
        jsonb_build_object('status', v_payment.status, 'amount', v_payment.amount),
        jsonb_build_object('status', 'rejected', 'reason', p_reason),
        jsonb_build_object(
            'reference_number', v_payment.reference_number,
            'rejection_reason', p_reason,
            'legal_basis', 'Ley de Mensajes de Datos y Firmas Electronicas G.O. 37.076'
        ),
        p_ip_address,
        p_user_agent
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'paymentId', p_payment_id,
        'profileId', v_payment.profile_id,
        'amount', v_payment.amount,
        'referenceNumber', v_payment.reference_number,
        'reason', p_reason
    );
END;
$$;

REVOKE ALL ON FUNCTION public.reject_ubii_payment(UUID, VARCHAR, UUID, VARCHAR, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_ubii_payment(UUID, VARCHAR, UUID, VARCHAR, TEXT) TO service_role, postgres;

DROP FUNCTION IF EXISTS public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR, VARCHAR);

CREATE FUNCTION public.record_ubii_field_collection(
    p_installment_id  UUID,
    p_staff_id        UUID,
    p_amount          NUMERIC,
    p_method          VARCHAR DEFAULT 'efectivo_campo',
    p_notes           TEXT DEFAULT NULL,
    p_reference       VARCHAR DEFAULT NULL,
    p_idempotency_key VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_result JSONB;
    v_payment_id UUID;
    v_existing RECORD;
    v_installment RECORD;
    v_loan RECORD;
    v_staff RECORD;
    v_profile_id UUID;
    v_reference VARCHAR;
    v_clean_key VARCHAR;
    v_installment_remaining NUMERIC;
    v_today_cash NUMERIC;
BEGIN
    IF p_staff_id IS NULL THEN
        RAISE EXCEPTION 'El prestamista es obligatorio.';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a cero.';
    END IF;

    IF p_installment_id IS NULL THEN
        RAISE EXCEPTION 'La cuota es obligatoria.';
    END IF;

    SELECT id, role, status, daily_cash_limit INTO v_staff
    FROM public.ubii_staff
    WHERE id = p_staff_id AND status = 'active'
    FOR UPDATE;

    IF v_staff.id IS NULL THEN
        RAISE EXCEPTION 'El personal indicado no existe o esta inactivo.'
            USING ERRCODE = '42501';
    END IF;

    v_clean_key := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');

    IF v_clean_key IS NOT NULL THEN
        SELECT id, loan_id, installment_id, amount, reference_number, collected_by, collection_method
          INTO v_existing
          FROM public.ubii_payments
         WHERE idempotency_key = v_clean_key
         LIMIT 1;

        IF v_existing.id IS NOT NULL THEN
            RETURN jsonb_build_object(
                'success', TRUE,
                'idempotent', TRUE,
                'paymentId', v_existing.id,
                'installmentId', v_existing.installment_id,
                'loanId', v_existing.loan_id,
                'collectedBy', v_existing.collected_by,
                'method', v_existing.collection_method,
                'amount', v_existing.amount,
                'referenceNumber', v_existing.reference_number
            );
        END IF;
    END IF;

    IF p_method = 'efectivo_campo' AND COALESCE(v_staff.daily_cash_limit, 0) > 0 THEN
        SELECT COALESCE(SUM(amount), 0) INTO v_today_cash
          FROM public.ubii_payments
         WHERE collected_by = p_staff_id
           AND collection_method = 'efectivo_campo'
           AND payment_date = CURRENT_DATE
           AND status = 'approved';

        IF v_today_cash + p_amount > v_staff.daily_cash_limit THEN
            RAISE EXCEPTION
                'La cobranza ($%) excede tu limite diario de efectivo en campo ($% disponible de $%).',
                p_amount, GREATEST(0, v_staff.daily_cash_limit - v_today_cash), v_staff.daily_cash_limit
                USING ERRCODE = '22023';
        END IF;
    END IF;

    SELECT * INTO v_installment
    FROM public.ubii_installments
    WHERE id = p_installment_id
    FOR UPDATE;

    IF v_installment.id IS NULL THEN
        RAISE EXCEPTION 'La cuota indicada no existe.';
    END IF;

    IF v_installment.status = 'paid' THEN
        RAISE EXCEPTION 'Esta cuota ya fue cobrada por completo.';
    END IF;

    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = v_installment.loan_id
    FOR UPDATE;

    IF v_loan.id IS NULL THEN
        RAISE EXCEPTION 'El credito de la cuota no existe.';
    END IF;

    IF v_loan.staff_id IS NOT NULL
       AND v_loan.staff_id <> p_staff_id
       AND v_staff.role NOT IN ('supervisor', 'admin') THEN
        RAISE EXCEPTION
            'Acceso denegado: no puedes registrar cobranzas sobre creditos asignados a otro prestamista.'
            USING ERRCODE = '42501';
    END IF;

    v_installment_remaining := GREATEST(
        0,
        COALESCE(v_installment.amount_due, v_installment.amount - COALESCE(v_installment.amount_paid, 0))
    );

    IF p_amount > v_installment_remaining + 0.01 THEN
        RAISE EXCEPTION
            'El monto cobrado ($%) supera el saldo pendiente de la cuota ($%).',
            p_amount, v_installment_remaining
            USING ERRCODE = '22023';
    END IF;

    IF p_amount > v_loan.remaining_amount + 0.01 THEN
        RAISE EXCEPTION
            'El monto cobrado ($%) supera el saldo restante del credito ($%).',
            p_amount, v_loan.remaining_amount
            USING ERRCODE = '22023';
    END IF;

    v_profile_id := v_loan.profile_id;

    v_reference := COALESCE(
        NULLIF(public.normalize_ubii_reference(p_reference), ''),
        'CAMPO-' || to_char(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(random() * 1000000)::TEXT, 6, '0')
    );

    INSERT INTO public.ubii_payments (
        loan_id, profile_id, installment_id, amount, payment_method,
        bank_origin, reference_number, payment_date, status,
        collected_by, collection_method, field_notes, idempotency_key, created_at
    ) VALUES (
        v_loan.id, v_profile_id, p_installment_id, p_amount,
        CASE WHEN p_method = 'pago_movil' THEN 'pago_movil' ELSE p_method END,
        'Campo',
        v_reference, CURRENT_DATE, 'pending_verification',
        p_staff_id, p_method, p_notes, v_clean_key, NOW()
    )
    RETURNING id INTO v_payment_id;

    v_result := public.approve_ubii_payment(v_payment_id, p_staff_id);

    UPDATE public.ubii_payments
       SET collected_by = p_staff_id,
           collection_method = p_method,
           field_notes = p_notes,
           updated_at = NOW()
     WHERE id = v_payment_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'idempotent', FALSE,
        'paymentId', v_payment_id,
        'installmentId', p_installment_id,
        'loanId', v_loan.id,
        'collectedBy', p_staff_id,
        'method', p_method,
        'amount', p_amount,
        'referenceNumber', v_reference,
        'detail', v_result
    );
END;
$$;

REVOKE ALL ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR, VARCHAR) TO service_role, postgres;

COMMIT;
