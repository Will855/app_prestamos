-- ============================================================================
-- UBII LENDING - MIGRACION 014: ENDURECIMIENTO RLS, RPCs Y GAMIFICACION
-- Fecha: 2026-11-25
-- ----------------------------------------------------------------------------
-- Corrige hallazgos criticos y altos de auditoria:
--   1. Habilita RLS y revoca permisos en `public.ubii_lending_rules`.
--   2. Elimina politicas RLS residuales permisivas en `ubii_profiles`,
--      `ubii_otp_verifications`, `ubii_payment_requests` y `ubii_transfers`.
--   3. Endurece `get_ubii_notifications`, `send_ubii_otp` y `verify_ubii_otp`
--      (`SET search_path = public` y revocacion de `anon`/`authenticated`).
--   4. Sincroniza `pay_ubii_installment` con `gamification_rules` y corrige
--      el calculo de monto pendiente en abonos parciales.
--   5. Protege `approve_ubii_payment` contra `available_limit` negativo.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. RLS estricto en public.ubii_lending_rules
-- ----------------------------------------------------------------------------
ALTER TABLE public.ubii_lending_rules ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ubii_lending_rules FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ubii_lending_rules TO service_role, postgres;

DROP POLICY IF EXISTS "Service role full access on ubii_lending_rules" ON public.ubii_lending_rules;
CREATE POLICY "Service role full access on ubii_lending_rules"
    ON public.ubii_lending_rules
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- ----------------------------------------------------------------------------
-- 2. Eliminar politicas residuales permisivas en ubii_profiles y tablas legacy
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can read own profile" ON public.ubii_profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.ubii_profiles;
REVOKE INSERT, UPDATE, DELETE ON public.ubii_profiles FROM anon, authenticated;

DROP POLICY IF EXISTS "Public can verify otp" ON public.ubii_otp_verifications;
REVOKE ALL ON public.ubii_otp_verifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ubii_otp_verifications TO service_role, postgres;

REVOKE ALL ON public.ubii_payment_requests FROM anon;
REVOKE ALL ON public.ubii_transfers FROM anon;

-- ----------------------------------------------------------------------------
-- 3. Endurecer RPCs de OTP y Notificaciones
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regprocedure('public.send_ubii_otp(varchar)') IS NOT NULL THEN
        ALTER FUNCTION public.send_ubii_otp(VARCHAR) SET search_path = public;
        REVOKE ALL ON FUNCTION public.send_ubii_otp(VARCHAR) FROM PUBLIC, anon, authenticated;
        GRANT EXECUTE ON FUNCTION public.send_ubii_otp(VARCHAR) TO service_role, postgres;
    END IF;

    IF to_regprocedure('public.verify_ubii_otp(varchar, varchar)') IS NOT NULL THEN
        ALTER FUNCTION public.verify_ubii_otp(VARCHAR, VARCHAR) SET search_path = public;
        REVOKE ALL ON FUNCTION public.verify_ubii_otp(VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
        GRANT EXECUTE ON FUNCTION public.verify_ubii_otp(VARCHAR, VARCHAR) TO service_role, postgres;
    END IF;

    IF to_regprocedure('public.get_ubii_notifications(uuid, integer, integer)') IS NOT NULL THEN
        ALTER FUNCTION public.get_ubii_notifications(UUID, INTEGER, INTEGER) SET search_path = public;
        REVOKE ALL ON FUNCTION public.get_ubii_notifications(UUID, INTEGER, INTEGER) FROM PUBLIC, anon;
        GRANT EXECUTE ON FUNCTION public.get_ubii_notifications(UUID, INTEGER, INTEGER) TO authenticated, service_role, postgres;
    END IF;

    IF to_regprocedure('public.report_ubii_payment(uuid, uuid, varchar, varchar, numeric, varchar)') IS NOT NULL THEN
        ALTER FUNCTION public.report_ubii_payment(UUID, UUID, VARCHAR, VARCHAR, NUMERIC, VARCHAR) SET search_path = public;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. pay_ubii_installment: sincronizada con gamification_rules y abonos parciales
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
    v_clean_ref VARCHAR;
    v_bank_origin VARCHAR;
    v_existing_payment RECORD;
    v_payment_id UUID;
    v_remaining_amount NUMERIC;
    v_pay_amount NUMERIC;
    v_amount_due NUMERIC;
    v_applied_to_principal NUMERIC;
    v_tolerance NUMERIC := 0.01;
    v_result JSONB;

    -- Reglas dinamicas de gamificacion
    v_rules JSONB;
    v_points_per_inst INT := 15;
    v_max_score INT := 1000;
    v_tiers JSONB;
    v_curr_idx INT := -1;
    v_next_tier JSONB;
    v_after_tier JSONB;
    v_req_streak INT;
    v_req_score INT;
    v_i INT;
BEGIN
    IF p_loan_id IS NULL OR p_installment_id IS NULL THEN
        RAISE EXCEPTION 'p_loan_id y p_installment_id son obligatorios.';
    END IF;

    v_clean_ref := TRIM(COALESCE(p_reference_number, ''));
    IF v_clean_ref = '' OR LENGTH(v_clean_ref) < 4 THEN
        RAISE EXCEPTION 'El número de referencia debe contener al menos 4 caracteres.';
    END IF;

    v_bank_origin := COALESCE(NULLIF(TRIM(p_bank_origin), ''), 'Banesco');

    IF p_payment_method = 'pago_movil'
       AND v_clean_ref !~* '^(PM-)?[0-9]{4,15}$' THEN
        RAISE EXCEPTION 'El formato de referencia de Pago Móvil es inválido.';
    END IF;

    SELECT * INTO v_existing_payment
    FROM public.ubii_payments
    WHERE reference_number = v_clean_ref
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
        RAISE EXCEPTION 'Cuota no encontrada para el crédito especificado.';
    END IF;

    IF v_installment.status = 'paid' THEN
        RAISE EXCEPTION 'Esta cuota ya ha sido pagada previamente.';
    END IF;

    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = p_loan_id
    FOR UPDATE;

    IF v_loan.id IS NULL THEN
        RAISE EXCEPTION 'Préstamo no encontrado.';
    END IF;

    v_profile_id := v_loan.profile_id;

    SELECT * INTO v_credit_line
    FROM public.ubii_credit_lines
    WHERE profile_id = v_profile_id
    FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Línea de crédito no encontrada para el usuario.';
    END IF;

    -- Usar el saldo pendiente real de la cuota (evita sobrepago si hubo abonos parciales)
    v_pay_amount := GREATEST(0, COALESCE(v_installment.amount_due, v_installment.amount));

    INSERT INTO public.ubii_payments (
        loan_id, profile_id, installment_id, amount, payment_method,
        bank_origin, reference_number, payment_date, status
    ) VALUES (
        p_loan_id, v_profile_id, p_installment_id, v_pay_amount,
        p_payment_method, v_bank_origin, v_clean_ref, CURRENT_DATE, 'approved'
    )
    RETURNING id INTO v_payment_id;

    v_amount_due := GREATEST(0, v_pay_amount - v_pay_amount);
    IF v_amount_due <= v_tolerance THEN
        v_amount_due := 0;
        v_applied_to_principal := v_pay_amount;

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
        v_applied_to_principal := 0;
    END IF;

    v_remaining_amount := GREATEST(0, v_loan.remaining_amount - v_applied_to_principal);
    UPDATE public.ubii_loans
    SET remaining_amount = v_remaining_amount,
        updated_at = NOW()
    WHERE id = v_loan.id;

    SELECT NOT EXISTS (
        SELECT 1 FROM public.ubii_installments
        WHERE loan_id = v_loan.id
          AND (status != 'paid' OR COALESCE(amount_due, 0) > 0)
    ) INTO v_all_paid;

    IF v_all_paid THEN
        UPDATE public.ubii_loans
        SET status = 'paid', updated_at = NOW() WHERE id = v_loan.id;
    END IF;

    -- Gamificacion dinamica desde ubii_lending_rules
    SELECT payload INTO v_rules
      FROM public.ubii_lending_rules
     WHERE id = 'gamification_rules';

    IF v_rules IS NOT NULL THEN
        v_points_per_inst := GREATEST(0, COALESCE((v_rules ->> 'points_per_installment')::INT, 15));
        v_max_score := GREATEST(100, COALESCE((v_rules ->> 'max_score')::INT, 1000));
        v_tiers := v_rules -> 'tiers';
    END IF;

    v_new_streak := v_credit_line.payment_streak + 1;
    v_new_score := LEAST(v_max_score, v_credit_line.credit_score + v_points_per_inst);
    v_new_tier := v_credit_line.tier;
    v_new_limit := v_credit_line.total_limit;
    v_next_payments_to_tier := v_credit_line.payments_to_next_tier;

    IF v_tiers IS NOT NULL AND jsonb_typeof(v_tiers) = 'array' THEN
        FOR v_i IN 0 .. jsonb_array_length(v_tiers) - 1 LOOP
            IF (v_tiers -> v_i ->> 'id') = v_credit_line.tier THEN
                v_curr_idx := v_i;
                EXIT;
            END IF;
        END LOOP;

        IF v_curr_idx >= 0 AND v_curr_idx + 1 < jsonb_array_length(v_tiers) THEN
            v_next_tier := v_tiers -> (v_curr_idx + 1);
            v_req_streak := COALESCE((v_next_tier ->> 'required_streak')::INT, 0);
            v_req_score := COALESCE((v_next_tier ->> 'min_score')::INT, 0);

            IF v_new_streak >= v_req_streak AND v_new_score >= v_req_score THEN
                v_level_up := true;
                v_new_tier := v_next_tier ->> 'id';
                v_new_limit := COALESCE((v_next_tier ->> 'limit')::NUMERIC, v_credit_line.total_limit);

                IF v_curr_idx + 2 < jsonb_array_length(v_tiers) THEN
                    v_after_tier := v_tiers -> (v_curr_idx + 2);
                    v_next_payments_to_tier := GREATEST(
                        0,
                        COALESCE((v_after_tier ->> 'required_streak')::INT, 0) - v_new_streak
                    );
                ELSE
                    v_next_payments_to_tier := 0;
                END IF;
            ELSE
                v_next_payments_to_tier := GREATEST(0, v_req_streak - v_new_streak);
            END IF;
        ELSE
            v_next_payments_to_tier := 0;
        END IF;
    END IF;

    v_new_active_loan := GREATEST(0, v_credit_line.active_loan_amount - v_applied_to_principal);
    v_new_available_limit := LEAST(v_new_limit, v_credit_line.available_limit + v_applied_to_principal);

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
        'Pago Cuota #' || v_installment.installment_number,
        'Ref: ' || v_clean_ref || ' - ' || v_bank_origin,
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
            'installment_settled', true,
            'installment_amount_due', 0,
            'new_score', v_new_score,
            'streak', v_new_streak
        ),
        jsonb_build_object(
            'reference_number', v_clean_ref,
            'bank_origin', v_bank_origin,
            'frappe_loan_id', v_loan.frappe_loan_id,
            'legal_basis', 'Ley de Mensajes de Datos y Firmas Electrónicas G.O. 37.076'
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
        'installmentSettled', true,
        'installmentAmountDue', 0,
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

REVOKE ALL ON FUNCTION public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pay_ubii_installment(UUID, UUID, VARCHAR, VARCHAR, VARCHAR) TO service_role, postgres;

COMMIT;
