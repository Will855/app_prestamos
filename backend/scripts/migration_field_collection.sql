-- ============================================================================
-- UBII LENDING - MIGRACION: COBRANZA EN CAMPO POR CUOTA (no por pago)
-- Fecha: 2026-11-19
--
-- Hallazgo (B3): la cobranza en campo esta rota por contrato.
--
--   El frontend (StaffCollectionModal) envia `paymentId` con el id de la
--   CUOTA (installment_id), porque el prestamista en campo no tiene un pago
--   creado: el pago lo genera la propia cobranza.
--
--   Pero la RPC `record_ubii_field_collection` hacia:
--       v_result := public.approve_ubii_payment(p_payment_id, p_staff_id);
--       UPDATE public.ubii_payments ... WHERE id = p_payment_id;
--
--   Es decir, buscaba un pago EXISTENTE con ese id. Como el prestamista
--   nunca crea el pago, la RPC no encontraba la orden y fallaba: la
--   cobranza en campo NO FUNCIONABA.
--
-- Correccion:
--   La RPC ahora recibe el installment_id, CREA el pago (estado
--   'pending_verification') y lo aprueba, todo dentro de la misma
--   transaccion y con la misma logica de amortizacion y gamificacion.
--
--   La firma antigua (payment_id) se conserva como wrapper deprecated para
--   no romper a los clientes que ya la usan, pero la ruta del backend pasa a
--   usar la nueva.
--
-- Nota sobre el subpago: la logica de amortizacion ahora es ACUMULATIVA
-- (ver migration_partial_payments.sql). Si el prestamista cobra una parte,
--   la cuota queda con saldo pendiente y el resto se cobra en la visita
--   siguiente.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Nueva RPC: cobranza en campo sobre una CUOTA
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR);

CREATE FUNCTION public.record_ubii_field_collection(
    p_installment_id UUID,
    p_staff_id       UUID,
    p_amount         NUMERIC,
    p_method         VARCHAR DEFAULT 'efectivo_campo',
    p_notes          TEXT DEFAULT NULL,
    p_reference      VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_result JSONB;
    v_payment_id UUID;
    v_installment RECORD;
    v_loan RECORD;
    v_profile_id UUID;
    v_reference VARCHAR;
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

    -- Bloquear la cuota y el credito.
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

    v_profile_id := v_loan.profile_id;

    -- Referencia: la que dio el prestamista, o una autogenerada por la
    -- cobranza en campo.
    v_reference := COALESCE(
        NULLIF(TRIM(p_reference), ''),
        'CAMPO-' || to_char(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(random() * 1000000)::TEXT, 6, '0')
    );

    -- Crear el pago que el prestamista cobra en campo.
    INSERT INTO public.ubii_payments (
        loan_id, profile_id, installment_id, amount, payment_method,
        bank_origin, reference_number, payment_date, status,
        collected_by, collection_method, field_notes, created_at
    ) VALUES (
        v_loan.id, v_profile_id, p_installment_id, p_amount,
        CASE WHEN p_method = 'pago_movil' THEN 'pago_movil' ELSE p_method END,
        'Campo',
        v_reference, CURRENT_DATE, 'pending_verification',
        p_staff_id, p_method, p_notes, NOW()
    )
    RETURNING id INTO v_payment_id;

    -- Aprobar: aplica la amortizacion, el scoring y la gamificacion con la
    -- misma logica que la mesa de control.
    v_result := public.approve_ubii_payment(v_payment_id, p_staff_id);

    -- Marcar el pago como cobrado en campo (tras la aprobacion, que exige
    -- estado 'pending_review' o 'pending_verification').
    UPDATE public.ubii_payments
       SET collected_by = p_staff_id,
           collection_method = p_method,
           field_notes = p_notes,
           updated_at = NOW()
     WHERE id = v_payment_id;

    RETURN jsonb_build_object(
        'success', TRUE,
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

REVOKE ALL ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR) FROM anon;
REVOKE ALL ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.record_ubii_field_collection(UUID, UUID, NUMERIC, VARCHAR, TEXT, VARCHAR) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 2. NOTA sobre la sobrecarga anterior
--
--    Antes existia una segunda sobrecarga con la firma
--    (payment_id, staff_id, amount, method, notes, reference, installment_id)
--    como wrapper de compatibilidad. Se ELIMINO: al tener un DEFAULT en el
--    ultimo parametro, PostgreSQL no puede resolver la llamada
--    ("function ... is not unique") y la cobranza en campo quedaba rota.
--
--    La firma canonica es la de installment_id. El frontend
--    (StaffCollectionModal) y la ruta del backend ya la usan.
-- ----------------------------------------------------------------------------

COMMIT;
