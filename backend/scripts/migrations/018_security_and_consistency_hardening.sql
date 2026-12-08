-- ============================================================================
-- UBII LENDING - MIGRACION: ENDURECIMIENTO DE KYC, PAGOS Y COBRANZA EN CAMPO
-- Fecha: 2026-11-25
--
-- Fusion Will855/ramiro -> main: este fichero era 013_security_and_consistency_hardening
-- en la rama Will855/ramiro. Se renumera a 018 porque main ya ocupa 013..017.
-- Contenido sin cambios respecto a la rama de origen.
--
-- Cierra hallazgos de seguridad y consistencia financiera en KYC y pagos:
--   KYC-1: Bloquear reenvio de KYC (submit_ubii_kyc) cuando el perfil ya
--          esta 'approved' (evita re-aprobaciones y level_up duplicados).
--   KYC-2: Bloquear reject_ubii_kyc cuando el perfil ya esta 'approved'.
--   KYC-3: Exigir OTP verificado en register_ubii_user (llamadas desde cliente),
--          normalizar cedula y telefono (+58 vs 0412, puntos/guiones), y
--          anadir CHECK sobre monthly_income.
--   KYC-4: Rechazar SVG (data:image/svg+xml) en validate_ubii_kyc_image;
--          solo aceptar raster seguro (jpeg, jpg, png, webp) en base64.
--   PAY-1: Idempotencia real en record_ubii_field_collection via
--          ubii_payments.idempotency_key.
--   PAY-2: Conservar estado 'overdue' cuando una cuota vencida recibe un
--          abono parcial en approve_ubii_payment (en vez de 'pending_review').
--   PAY-3: Eliminar descuadre de $0.01 por tolerancia en approve_ubii_payment
--          y pay_ubii_installment, aplicando GREATEST(0, ...) y cerrando el
--          saldo restante del prestamo en 0 al liquidar todas las cuotas.
--   PAY-4: Normalizar referencias bancarias (001234 -> 1234) y excluir pagos
--          'rejected' de los indices unicos de referencia.
--   PAY-6: Validar pertenencia de cartera (staff_id) y tope contra saldo de
--          cuota/prestamo en record_ubii_field_collection.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Funciones auxiliares de normalizacion
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.normalize_ubii_phone(p_phone VARCHAR)
RETURNS VARCHAR
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_digits TEXT;
BEGIN
    v_digits := REGEXP_REPLACE(COALESCE(p_phone, ''), '[^\d]', '', 'g');
    IF v_digits = '' THEN
        RETURN '';
    END IF;

    -- +584121234567 / 584121234567 -> 04121234567
    IF LENGTH(v_digits) = 12 AND LEFT(v_digits, 2) = '58' THEN
        v_digits := '0' || SUBSTRING(v_digits FROM 3);
    -- 4121234567 -> 04121234567
    ELSIF LENGTH(v_digits) = 10 AND LEFT(v_digits, 1) = '4' THEN
        v_digits := '0' || v_digits;
    END IF;

    RETURN v_digits;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_ubii_cedula(p_cedula VARCHAR)
RETURNS VARCHAR
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_digits TEXT;
BEGIN
    v_digits := REGEXP_REPLACE(COALESCE(p_cedula, ''), '[^\d]', '', 'g');
    IF v_digits = '' THEN
        RETURN '';
    END IF;
    v_digits := LTRIM(v_digits, '0');
    IF v_digits = '' THEN
        RETURN '0';
    END IF;
    RETURN v_digits;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_ubii_reference(p_ref VARCHAR)
RETURNS VARCHAR
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_clean TEXT;
    v_stripped TEXT;
BEGIN
    v_clean := UPPER(TRIM(COALESCE(p_ref, '')));
    IF v_clean = '' THEN
        RETURN '';
    END IF;

    -- Referencias puramente numericas (ej. '001234' vs '1234')
    IF v_clean ~ '^[0-9]+$' THEN
        v_stripped := LTRIM(v_clean, '0');
        RETURN CASE WHEN v_stripped = '' THEN '0' ELSE v_stripped END;
    END IF;

    -- Prefijo PM- seguido de digitos (ej. 'PM-001234' -> 'PM-1234')
    IF v_clean ~ '^PM-[0-9]+$' THEN
        v_stripped := LTRIM(SUBSTRING(v_clean FROM 4), '0');
        RETURN 'PM-' || CASE WHEN v_stripped = '' THEN '0' ELSE v_stripped END;
    END IF;

    RETURN v_clean;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. validate_ubii_kyc_image: bloquear SVG y exigir raster base64 seguro
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.validate_ubii_kyc_image(p_image TEXT, p_label TEXT)
RETURNS VOID
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_len INTEGER;
    v_prefix TEXT;
BEGIN
    IF p_image IS NULL OR TRIM(p_image) = '' THEN
        RAISE EXCEPTION 'La imagen de % esta vacia.', p_label
            USING ERRCODE = '22023';
    END IF;

    v_len := LENGTH(p_image);

    IF v_len > 1500000 THEN
        RAISE EXCEPTION
            'La imagen de % supera el limite permitido (% de bytes). Reduzca la resolucion o comprima la foto.',
            p_label,
            v_len
            USING ERRCODE = '22023';
    END IF;

    v_prefix := LOWER(LEFT(TRIM(p_image), 40));

    -- Solo formatos raster seguros en base64 (rechaza svg+xml y payloads inline).
    IF v_prefix !~ '^data:image/(jpeg|jpg|png|webp);base64,' THEN
        RAISE EXCEPTION
            'La imagen de % tiene un formato no permitido. Solo se aceptan JPEG, PNG o WEBP en base64.',
            p_label
            USING ERRCODE = '22023';
    END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. submit_ubii_kyc: bloquear reenvio si el perfil ya fue aprobado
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

    IF v_profile.kyc_status = 'approved' THEN
        RAISE EXCEPTION
            'Tu identidad ya fue aprobada. No es posible reenviar recaudos KYC.'
            USING ERRCODE = '22023';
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
-- 4. reject_ubii_kyc: bloquear rechazo sobre un perfil ya aprobado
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

    IF v_old_kyc_status = 'approved' THEN
        RAISE EXCEPTION
            'No se puede rechazar una identidad que ya fue aprobada.'
            USING ERRCODE = '22023';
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

REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 5. Constraint monthly_income + normalizacion en OTP y register_ubii_user
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_profiles
    DROP CONSTRAINT IF EXISTS ubii_profiles_monthly_income_check;

ALTER TABLE public.ubii_profiles
    ADD CONSTRAINT ubii_profiles_monthly_income_check
    CHECK (monthly_income IS NULL OR (monthly_income >= 0 AND monthly_income <= 1000000)) NOT VALID;

CREATE OR REPLACE FUNCTION public.send_ubii_otp(p_identifier character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public
    AS $_$
DECLARE
    v_code VARCHAR(6);
    v_recent_count INT;
    v_clean_id VARCHAR(120);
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

    v_code := LPAD((FLOOR(RANDOM() * 900000) + 100000)::TEXT, 6, '0');

    INSERT INTO public.ubii_otp_verifications (
        identifier, otp_code, expires_at, attempts, verified
    ) VALUES (
        v_clean_id, v_code, NOW() + INTERVAL '3 minutes', 0, FALSE
    );

    RETURN jsonb_build_object(
        'success', true,
        'message', 'Codigo de seguridad enviado exitosamente',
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
    v_rec RECORD;
BEGIN
    IF p_identifier LIKE '%@%' THEN
        v_clean_id := LOWER(TRIM(p_identifier));
    ELSE
        v_clean_id := public.normalize_ubii_phone(p_identifier);
    END IF;

    v_clean_code := TRIM(p_code);

    SELECT * INTO v_rec
    FROM public.ubii_otp_verifications
    WHERE identifier = v_clean_id
      AND verified = FALSE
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

    IF v_rec.otp_code != v_clean_code THEN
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
    v_clean_cedula VARCHAR(15);
    v_clean_phone VARCHAR(25);
    v_clean_email VARCHAR(120);
    v_income NUMERIC;
BEGIN
    v_caller := public.ubii_caller_id();

    IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
        RAISE EXCEPTION
            'Acceso denegado: no se puede registrar un perfil ajeno a la sesion activa.'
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

    -- Las llamadas desde navegador/PostgREST deben demostrar OTP verificado reciente.
    IF v_caller IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1
              FROM public.ubii_otp_verifications
             WHERE identifier IN (v_clean_phone, v_clean_email)
               AND verified = TRUE
               AND created_at > NOW() - INTERVAL '30 minutes'
        ) THEN
            RAISE EXCEPTION
                'Debes verificar el codigo OTP de tu telefono antes de completar el registro.'
                USING ERRCODE = '42501';
        END IF;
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

    INSERT INTO public.ubii_profiles (
        auth_user_id, cedula_type, cedula_number, first_name, last_name,
        phone, email, occupation, monthly_income, birth_date,
        device_fingerprint, ip_address, kyc_status
    ) VALUES (
        p_auth_user_id, UPPER(TRIM(COALESCE(p_cedula_type, 'V'))), v_clean_cedula,
        TRIM(p_first_name), TRIM(p_last_name),
        v_clean_phone, v_clean_email, p_occupation, v_income, p_birth_date,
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
            'status', 'suspended'
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) FROM anon;
GRANT EXECUTE ON FUNCTION public.register_ubii_user(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, NUMERIC, DATE, VARCHAR, VARCHAR) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. ubii_payments: idempotency_key e indices unicos normalizados (excluye rejected)
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_payments
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ubii_payments_idempotency_key
    ON public.ubii_payments(idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- Limpieza preventiva por si existieran duplicados normalizados no rechazados.
DO $$
DECLARE
    v_dupes RECORD;
BEGIN
    FOR v_dupes IN
        SELECT public.normalize_ubii_reference(reference_number) AS norm_ref
          FROM public.ubii_payments
         WHERE status <> 'rejected'
         GROUP BY public.normalize_ubii_reference(reference_number)
        HAVING COUNT(*) > 1
    LOOP
        UPDATE public.ubii_payments
           SET status = 'rejected',
               updated_at = NOW()
         WHERE public.normalize_ubii_reference(reference_number) = v_dupes.norm_ref
           AND status <> 'rejected'
           AND id <> (
               SELECT id FROM public.ubii_payments
                WHERE public.normalize_ubii_reference(reference_number) = v_dupes.norm_ref
                  AND status <> 'rejected'
                ORDER BY created_at ASC, id ASC
                LIMIT 1
           );
    END LOOP;
END $$;

DROP INDEX IF EXISTS public.idx_ubii_payments_reference_unique;
DROP INDEX IF EXISTS public.idx_unique_payment_ref;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ubii_payments_reference_unique
    ON public.ubii_payments (public.normalize_ubii_reference(reference_number))
    WHERE status <> 'rejected';

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_payment_ref
    ON public.ubii_payments (bank_origin, public.normalize_ubii_reference(reference_number))
    WHERE status <> 'rejected';

-- ----------------------------------------------------------------------------
-- 7. report_ubii_payment: normalizacion de referencia y reintento tras rejected
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.report_ubii_payment(
    p_loan_id uuid,
    p_installment_id uuid,
    p_reference_number character varying,
    p_bank_origin character varying DEFAULT 'Banesco'::character varying,
    p_amount numeric DEFAULT NULL::numeric,
    p_payment_method character varying DEFAULT 'pago_movil'::character varying
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_installment RECORD;
    v_loan RECORD;
    v_profile_id UUID;
    v_raw_ref VARCHAR;
    v_clean_ref VARCHAR;
    v_bank_origin VARCHAR;
    v_amount NUMERIC;
    v_max_due NUMERIC;
    v_payment_id UUID;
    v_result JSONB;
BEGIN
    IF p_loan_id IS NULL OR p_installment_id IS NULL THEN
        RAISE EXCEPTION 'p_loan_id y p_installment_id son requeridos.';
    END IF;

    v_raw_ref := TRIM(COALESCE(p_reference_number, ''));
    IF v_raw_ref = '' THEN
        RAISE EXCEPTION 'El numero de referencia bancaria es obligatorio.';
    END IF;

    IF LENGTH(v_raw_ref) < 4 THEN
        RAISE EXCEPTION 'El numero de referencia debe tener al menos 4 caracteres.';
    END IF;

    v_clean_ref := public.normalize_ubii_reference(v_raw_ref);
    v_bank_origin := COALESCE(NULLIF(TRIM(p_bank_origin), ''), 'Banesco');

    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = p_loan_id;

    IF v_loan.id IS NULL THEN
        RAISE EXCEPTION 'Prestamo no encontrado.';
    END IF;

    v_profile_id := v_loan.profile_id;

    IF public.ubii_caller_id() IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_profiles
            WHERE id = v_profile_id AND auth_user_id = public.ubii_caller_id()
        ) THEN
            RAISE EXCEPTION 'No autorizado para reportar pagos de este credito.';
        END IF;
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

    IF v_installment.status = 'pending_review' THEN
        RAISE EXCEPTION 'Esta cuota ya tiene un pago reportado en proceso de verificacion.';
    END IF;

    v_max_due := GREATEST(0, COALESCE(v_installment.amount_due, v_installment.amount));
    v_amount := COALESCE(p_amount, v_max_due);
    IF v_amount <= 0 THEN
        RAISE EXCEPTION 'El monto del pago debe ser mayor a cero.';
    END IF;

    IF v_amount > v_max_due + 0.01 THEN
        RAISE EXCEPTION 'El monto reportado ($%) supera el saldo pendiente de la cuota ($%).', v_amount, v_max_due;
    END IF;

    -- Anti-Replay: permite reutilizar referencias cuyo intento previo fue rejected.
    IF EXISTS (
        SELECT 1 FROM public.ubii_payments
        WHERE public.normalize_ubii_reference(reference_number) = v_clean_ref
          AND status <> 'rejected'
    ) THEN
        RAISE EXCEPTION 'Esta referencia bancaria (%) ya fue registrada previamente.', v_clean_ref;
    END IF;

    INSERT INTO public.ubii_payments (
        loan_id, profile_id, installment_id, amount, payment_method,
        bank_origin, reference_number, payment_date, status, created_at, updated_at
    ) VALUES (
        p_loan_id, v_profile_id, p_installment_id, v_amount,
        COALESCE(p_payment_method, 'pago_movil'), v_bank_origin,
        v_clean_ref, CURRENT_DATE, 'pending_review', NOW(), NOW()
    )
    RETURNING id INTO v_payment_id;

    UPDATE public.ubii_installments
    SET status = 'pending_review'
    WHERE id = p_installment_id;

    PERFORM public.log_ubii_audit(
        'REPORT_PAYMENT',
        'payments',
        NULL,
        v_profile_id,
        'ubii_payments',
        v_payment_id,
        jsonb_build_object('status', v_installment.status, 'installment_number', v_installment.installment_number),
        jsonb_build_object('status', 'pending_review', 'amount', v_amount),
        jsonb_build_object('reference_number', v_clean_ref, 'bank_origin', v_bank_origin, 'method', COALESCE(p_payment_method, 'pago_movil'))
    );

    PERFORM public.create_ubii_notification(
        v_profile_id,
        'Pago Reportado: Cuota #' || v_installment.installment_number,
        'Hemos recibido tu comprobante (Ref: ' || v_clean_ref || '). Esta siendo verificado por la Mesa de Control.',
        'payment',
        jsonb_build_object(
            'paymentId', v_payment_id,
            'loanId', p_loan_id,
            'installmentId', p_installment_id,
            'amount', v_amount,
            'referenceNumber', v_clean_ref,
            'status', 'pending_review'
        )
    );

    SELECT jsonb_build_object(
        'success', true,
        'paymentId', v_payment_id,
        'status', 'pending_review',
        'loanId', p_loan_id,
        'installmentId', p_installment_id,
        'installmentNumber', v_installment.installment_number,
        'amount', v_amount,
        'bankOrigin', v_bank_origin,
        'referenceNumber', v_clean_ref,
        'message', 'Reporte de pago recibido exitosamente. En proceso de verificacion por la Mesa de Control.'
    ) INTO v_result;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.report_ubii_payment(UUID, UUID, VARCHAR, VARCHAR, NUMERIC, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.report_ubii_payment(UUID, UUID, VARCHAR, VARCHAR, NUMERIC, VARCHAR) FROM anon;
REVOKE ALL ON FUNCTION public.report_ubii_payment(UUID, UUID, VARCHAR, VARCHAR, NUMERIC, VARCHAR) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.report_ubii_payment(UUID, UUID, VARCHAR, VARCHAR, NUMERIC, VARCHAR) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 8. approve_ubii_payment: fija tolerancia $0.01, GREATEST(0, ...) y overdue
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.approve_ubii_payment(UUID, UUID);

CREATE FUNCTION public.approve_ubii_payment(
    p_payment_id UUID,
    p_reviewer_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_payment RECORD;
    v_installment RECORD;
    v_loan RECORD;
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
    v_remaining_amount NUMERIC;
    v_result JSONB;

    v_installment_remaining NUMERIC;
    v_amount_due NUMERIC;
    v_applied_to_principal NUMERIC;
    v_tolerance NUMERIC := 0.01;
BEGIN
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'p_payment_id es obligatorio.';
    END IF;

    SELECT * INTO v_payment
    FROM public.ubii_payments
    WHERE id = p_payment_id
    FOR UPDATE;

    IF v_payment.id IS NULL THEN
        RAISE EXCEPTION 'Pago no encontrado en ubii_payments.';
    END IF;

    IF v_payment.status = 'approved' THEN
        RAISE EXCEPTION 'Este pago ya ha sido aprobado previamente.';
    END IF;

    IF v_payment.status NOT IN ('pending_review', 'pending_verification') THEN
        RAISE EXCEPTION 'El pago no esta en estado pendiente de revision (estado actual: %).', v_payment.status;
    END IF;

    IF v_payment.installment_id IS NOT NULL THEN
        SELECT * INTO v_installment
        FROM public.ubii_installments
        WHERE id = v_payment.installment_id AND loan_id = v_payment.loan_id
        FOR UPDATE;
    ELSE
        SELECT * INTO v_installment
        FROM public.ubii_installments
        WHERE loan_id = v_payment.loan_id AND status IN ('pending_review', 'overdue', 'due_soon', 'pending')
        ORDER BY installment_number ASC
        LIMIT 1
        FOR UPDATE;
    END IF;

    IF v_installment.id IS NULL THEN
        RAISE EXCEPTION 'No se encontro cuota pendiente para el credito asociado al pago.';
    END IF;

    IF v_installment.status = 'paid' THEN
        RAISE EXCEPTION 'Esta cuota ya ha sido pagada previamente.';
    END IF;

    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = v_payment.loan_id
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
        RAISE EXCEPTION 'Linea de credito no encontrada.';
    END IF;

    v_installment_remaining := GREATEST(
        0,
        COALESCE(v_installment.amount_due, v_installment.amount - COALESCE(v_installment.amount_paid, 0))
    );
    v_amount_due := GREATEST(0, v_installment_remaining - v_payment.amount);

    -- Cuota saldada (tolerancia de 1 centimo absorbida para no descuadrar el cupo).
    IF v_amount_due <= v_tolerance THEN
        v_amount_due := 0;
        v_applied_to_principal := v_installment_remaining;

        UPDATE public.ubii_installments
        SET status = 'paid',
            amount_paid = COALESCE(amount_paid, 0) + v_payment.amount,
            amount_due = 0,
            paid_at = NOW()
        WHERE id = v_installment.id;

        UPDATE public.ubii_installments
        SET status = 'due_soon'
        WHERE loan_id = v_loan.id
          AND installment_number = v_installment.installment_number + 1
          AND status = 'pending';
    ELSE
        -- Pago parcial: conserva 'overdue' si vencio o vuelve a 'due_soon'.
        v_applied_to_principal := LEAST(v_payment.amount, v_installment_remaining);

        UPDATE public.ubii_installments
        SET status = CASE
                WHEN v_installment.due_date < CURRENT_DATE THEN 'overdue'
                ELSE 'due_soon'
            END,
            amount_paid = COALESCE(amount_paid, 0) + v_payment.amount,
            amount_due = v_amount_due
        WHERE id = v_installment.id;
    END IF;

    UPDATE public.ubii_payments
    SET status = 'approved',
        installment_id = v_installment.id,
        updated_at = NOW()
    WHERE id = p_payment_id;

    SELECT NOT EXISTS (
        SELECT 1 FROM public.ubii_installments
        WHERE loan_id = v_loan.id
          AND (status != 'paid' OR COALESCE(amount_due, 0) > 0)
    ) INTO v_all_paid;

    IF v_all_paid THEN
        v_remaining_amount := 0;
        v_applied_to_principal := GREATEST(v_applied_to_principal, v_loan.remaining_amount);
        UPDATE public.ubii_loans
        SET remaining_amount = 0,
            status = 'paid',
            updated_at = NOW()
        WHERE id = v_loan.id;
    ELSE
        v_remaining_amount := GREATEST(0, v_loan.remaining_amount - v_applied_to_principal);
        UPDATE public.ubii_loans
        SET remaining_amount = v_remaining_amount,
            updated_at = NOW()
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
        v_profile_id,
        'repayment',
        CASE WHEN v_amount_due = 0
             THEN 'Pago Cuota #' || v_installment.installment_number
             ELSE 'Pago Parcial Cuota #' || v_installment.installment_number END,
        'Ref: ' || v_payment.reference_number || ' - ' || COALESCE(v_payment.bank_origin, 'Banesco')
            || CASE WHEN v_amount_due = 0
                   THEN ''
                   ELSE ' (pendiente ' || v_amount_due || ' USD)' END,
        v_payment.amount,
        false,
        NOW()
    );

    IF v_level_up THEN
        INSERT INTO public.ubii_transactions (
            profile_id, type, title, description, amount, positive, created_at
        ) VALUES (
            v_profile_id,
            'level_up',
            '¡Ascenso a Nivel ' || UPPER(v_new_tier) || '!',
            'Nuevo limite de credito desbloqueado: $' || v_new_limit,
            v_new_limit,
            true,
            NOW()
        );
    END IF;

    PERFORM public.log_ubii_audit(
        'APPROVE_PAYMENT',
        'payments',
        p_reviewer_id,
        v_profile_id,
        'ubii_payments',
        p_payment_id,
        jsonb_build_object(
            'status', 'pending_review',
            'installment_number', v_installment.installment_number
        ),
        jsonb_build_object(
            'status', 'approved',
            'amount', v_payment.amount,
            'applied_to_principal', v_applied_to_principal,
            'installment_settled', (v_amount_due = 0),
            'installment_amount_due', v_amount_due,
            'new_score', v_new_score,
            'streak', v_new_streak
        ),
        jsonb_build_object(
            'reference_number', v_payment.reference_number,
            'bank_origin', v_payment.bank_origin,
            'frappe_loan_id', v_loan.frappe_loan_id,
            'legal_basis', 'Ley de Mensajes de Datos y Firmas Electronicas G.O. 37.076'
        )
    );

    PERFORM public.create_ubii_notification(
        v_profile_id,
        CASE WHEN v_amount_due = 0
             THEN 'Cuota #' || v_installment.installment_number || ' Verificada y Aprobada'
             ELSE 'Pago Parcial Registrado - Cuota #' || v_installment.installment_number END,
        CASE WHEN v_amount_due = 0
             THEN 'Tu pago de $' || v_payment.amount || ' USD (Ref: ' || v_payment.reference_number
                  || ') ha sido aprobado. ¡+25 Puntos de Score!'
             ELSE 'Recibimos $' || v_payment.amount || ' USD (Ref: ' || v_payment.reference_number
                  || '). Saldo pendiente de esta cuota: $' || v_amount_due || ' USD.'
             END,
        'payment',
        jsonb_build_object(
            'paymentId', p_payment_id,
            'loanId', v_loan.id,
            'installmentId', v_installment.id,
            'amountPaid', v_payment.amount,
            'amountDue', v_amount_due,
            'installmentSettled', (v_amount_due = 0),
            'referenceNumber', v_payment.reference_number,
            'frappeLoanId', v_loan.frappe_loan_id
        )
    );

    SELECT jsonb_build_object(
        'success', true,
        'paymentId', p_payment_id,
        'loanId', v_loan.id,
        'loanNumber', v_loan.loan_number,
        'frappeLoanId', v_loan.frappe_loan_id,
        'installmentId', v_installment.id,
        'installmentNumber', v_installment.installment_number,
        'amountPaid', v_payment.amount,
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
        'bankOrigin', v_payment.bank_origin,
        'referenceNumber', v_payment.reference_number
    ) INTO v_result;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_ubii_payment(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_ubii_payment(UUID, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.approve_ubii_payment(UUID, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.approve_ubii_payment(UUID, UUID) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 9. pay_ubii_installment: normalizacion de ref, GREATEST(0, ...) y saldo real
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR);

CREATE FUNCTION public.pay_ubii_installment(
    p_loan_id UUID,
    p_installment_id UUID,
    p_payment_method VARCHAR,
    p_reference_number VARCHAR,
    p_bank_origin VARCHAR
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
    v_pay_amount := v_installment_remaining;

    IF v_pay_amount <= 0 THEN
        RAISE EXCEPTION 'Esta cuota ya no tiene saldo pendiente.';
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

REVOKE ALL ON FUNCTION public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR) FROM anon;
REVOKE ALL ON FUNCTION public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 10. record_ubii_field_collection: idempotencyKey, cartera y tope de monto
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR);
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

    SELECT id, role, status INTO v_staff
    FROM public.ubii_staff
    WHERE id = p_staff_id AND status = 'active';

    IF v_staff.id IS NULL THEN
        RAISE EXCEPTION 'El personal indicado no existe o esta inactivo.'
            USING ERRCODE = '42501';
    END IF;

    v_clean_key := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');

    -- Idempotencia antes de mutar: evita doble cobro en reintentos offline/timeout.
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

    -- Autorizacion de cartera: solo el titular asignado o supervisor/admin.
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

REVOKE ALL ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR, VARCHAR) FROM anon;
REVOKE ALL ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR, VARCHAR) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR, VARCHAR) TO service_role, postgres;

COMMIT;
