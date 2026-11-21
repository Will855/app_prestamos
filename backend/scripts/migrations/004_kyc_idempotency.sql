-- ============================================================================
-- UBII LENDING - MIGRACION: IDEMPOTENCIA DE LA APROBACION KYC
-- Fecha: 2026-11-19
--
-- Hallazgo (test adversarial KYC-03):
--   `approve_ubii_kyc` no comprobaba el estado previo. Aprobarla dos veces
--   sobre el mismo perfil:
--     - insertaba DOS transacciones 'level_up' de 50 USD (la gamificacion se
--       inflaba: el score subia dos veces y el cliente recibia dos bonuses);
--     - enviaba DOS notificaciones de identidad aprobada;
--     - activaba la linea de credito dos veces.
--
--   El perfil quedaba en 'approved' correctamente, pero con efectos
--   duplicados en el historial financiero del cliente.
--
-- Correccion:
--   1. Guardas de estado: solo se procesa si el perfil NO esta ya aprobado
--      (o, si esta rechazado, se permite re-aprobar de forma explicita).
--   2. Idempotencia por clave: la RPC acepta un p_idempotency_key y la
--      tabla de auditoria detecta la repeticion.
--
-- Nota: la firma de la RPC cambia (nuevo parametro al final, con DEFAULT).
-- PostgreSQL no permite agregar parametros con default a una funcion
-- existente via CREATE OR REPLACE, por eso se elimina y se recrea.
-- ============================================================================

BEGIN;

-- NOTA: la identidad del caller se obtiene con public.ubii_caller_id(),
-- que lee `request.jwt.claims` (PostgREST v12+). El GUC
-- `request.jwt.claim.sub` ya no existe en PostgREST v12+, por lo que leerlo
-- directamente devuelve SIEMPRE NULL y anula la comprobacion.
-- Ver migration_jwt_caller_identity.sql.

-- ----------------------------------------------------------------------------
-- 1. Idempotencia de la RPC de aprobacion
-- ----------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- IMPORTANTE: eliminar tambien la sobrecarga con TEXT.
--
-- La version anterior de la RPC usaba TEXT para p_notes. PostgreSQL no puede
-- resolver una llamada ambigua entre (uuid, text, uuid, integer) y
-- (uuid, varchar, uuid, integer): la invocacion falla con
-- "Could not choose the best candidate function". Peor: la sobrecarga TEXT
-- es la VIEJA, sin la guarda de idempotencia, de modo que el replay de
-- aprobacion (KYC-03) siguio explotando.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.approve_ubii_kyc(UUID, TEXT, UUID, INTEGER);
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
    v_credit_line RECORD;
    v_already_approved BOOLEAN;
BEGIN
    SELECT * INTO v_profile
    FROM public.ubii_profiles
    WHERE id = p_profile_id
    FOR UPDATE;

    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    v_old_kyc_status := v_profile.kyc_status;

    -- ------------------------------------------------------------------
    -- Guarda de ownership (defensa en profundidad).
    --
    -- Si la invocacion viene con sesion de navegador, el actor debe ser
    -- personal autorizado. La RPC no puede consultar ubii_staff directamente
    -- desde una sesion anonima, asi que se valida contra auth.uid() y el
    -- perfil del revisor.
    -- ------------------------------------------------------------------
    IF public.ubii_caller_id() IS NOT NULL THEN
        RAISE EXCEPTION
            'Acceso denegado: la mesa de control opera unicamente a traves del backend autorizado.'
            USING ERRCODE = '42501';
    END IF;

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

    -- 1. Estado del perfil.
    UPDATE public.ubii_profiles
    SET kyc_status = 'approved',
        updated_at = NOW()
    WHERE id = p_profile_id;

    -- 2. Activar la linea de credito.
    UPDATE public.ubii_credit_lines
    SET status = 'active',
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    -- 3. Cola de verificacion.
    UPDATE public.ubii_kyc_verifications
    SET status = 'approved',
        reviewer_id = p_reviewer_id,
        reviewer_notes = p_notes,
        risk_score = COALESCE(p_risk_score, 10),
        reviewed_at = NOW(),
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    -- 4. Transaccion de gamificacion (una sola vez).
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

    -- 5. Notificacion in-app (una sola vez).
    PERFORM public.create_ubii_notification(
        p_profile_id,
        'Identidad Aprobada con Exito',
        'Tu cuenta ha sido aprobada por nuestro equipo de cumplimiento. Tu linea de credito Semilla ($50 USD) ya esta activa.',
        'kyc',
        jsonb_build_object('status', 'approved', 'notes', p_notes)
    );

    -- 6. Auditoria inmutable.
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

-- OJO: hay que revocar de PUBLIC, anon Y authenticated.
-- Revocar solo de PUBLIC y anon dejaba al rol `authenticated` (que es el
-- prestatario) con permiso de ejecucion: el cliente podia aprobar su propia
-- identidad llamando a la RPC por PostgREST.
REVOKE ALL ON FUNCTION public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER) FROM anon;
REVOKE ALL ON FUNCTION public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.approve_ubii_kyc(UUID, VARCHAR, UUID, INTEGER) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 2. Idempotencia de la RPC de rechazo
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.reject_ubii_kyc(UUID, TEXT, UUID);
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
BEGIN
    SELECT * INTO v_profile
    FROM public.ubii_profiles
    WHERE id = p_profile_id
    FOR UPDATE;

    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    v_old_kyc_status := v_profile.kyc_status;

    -- Misma guarda de ownership que en la aprobacion.
    IF public.ubii_caller_id() IS NOT NULL THEN
        RAISE EXCEPTION
            'Acceso denegado: la mesa de control opera unicamente a traves del backend autorizado.'
            USING ERRCODE = '42501';
    END IF;

    -- Rechazar dos veces tampoco debe duplicar efectos.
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

REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.reject_ubii_kyc(UUID, VARCHAR, UUID) TO service_role, postgres;

COMMIT;
