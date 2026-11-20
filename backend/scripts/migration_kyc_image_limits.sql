-- ============================================================================
-- UBII LENDING - MIGRACION: LIMITE DE TAMANO DE FOTOS KYC
-- Fecha: 2026-11-19
--
-- Hallazgo (test adversarial KYC-08):
--   submit_ubii_kyc aceptaba fotos de tamano arbitrario. El navegador
--   enviaba el dataURL completo (base64) y se guardaba tal cual en una
--   columna TEXT. Un atacante podia meter 2 MB por foto y por perfil,
--   saturando la tabla sin ninguna validacion.
--
--   Medido en el test: 2.097.175 bytes almacenados en una sola columna.
--
-- Correccion:
--   1. La RPC rechaza cualquier foto que exceda el limite (1.500.000 bytes
--      del dataURL, ~1.1 MB de imagen binaria).
--   2. La foto debe ser un dataURL de imagen (no texto arbitrario).
--   3. Se conservan los fotos ya existentes: la migracion no borra nada.
-- ============================================================================

BEGIN;

-- NOTA: la identidad del caller se obtiene con public.ubii_caller_id(),
-- que lee `request.jwt.claims` (PostgREST v12+). El GUC
-- `request.jwt.claim.sub` ya no existe en PostgREST v12+, por lo que leerlo
-- directamente devuelve SIEMPRE NULL y anula la comprobacion.
-- Ver migration_jwt_caller_identity.sql.

-- ----------------------------------------------------------------------------
-- 1. Funcion auxiliar de validacion de imagen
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

    -- Limite de tamano del dataURL (base64 ~ 4/3 del binario).
    IF v_len > 1500000 THEN
        RAISE EXCEPTION
            'La imagen de % supera el limite permitido (% de bytes). Reduzca la resolucion o comprima la foto.',
            p_label,
            v_len
            USING ERRCODE = '22023';
    END IF;

    -- Debe ser un dataURL de imagen.
    v_prefix := LOWER(LEFT(TRIM(p_image), 30));
    IF v_prefix NOT LIKE 'data:image/%' THEN
        RAISE EXCEPTION
            'La imagen de % no tiene un formato valido (se espera data:image/...).',
            p_label
            USING ERRCODE = '22023';
    END IF;
END;
$$;

COMMENT ON FUNCTION public.validate_ubii_kyc_image(TEXT, TEXT) IS
    'Valida que una foto KYC sea un dataURL de imagen dentro del limite de tamano.';

-- ----------------------------------------------------------------------------
-- 2. submit_ubii_kyc con validacion de tamano
-- ----------------------------------------------------------------------------

-- La version previa declara defaults en los parametros: CREATE OR REPLACE no
-- puede eliminarlos, asi que se elimina primero.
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

    -- Validacion de tamano y formato ANTES de tocar la base de datos.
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

REVOKE ALL ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) FROM anon;
GRANT EXECUTE ON FUNCTION public.submit_ubii_kyc(UUID, TEXT, TEXT, VARCHAR, VARCHAR, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.validate_ubii_kyc_image(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_ubii_kyc_image(TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.validate_ubii_kyc_image(TEXT, TEXT) TO authenticated;

COMMIT;
