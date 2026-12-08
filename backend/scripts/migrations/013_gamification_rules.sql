-- ============================================================================
-- UBII LENDING - MIGRACION 013: GAMIFICACION Y NIVELES EDITABLES
-- Fecha: 2026-11-25
-- ----------------------------------------------------------------------------
-- Saca los umbrales de gamificacion (puntos por cuota, techo de score,
-- cuotas requeridas, score minimo y cupo por nivel) de constantes hardcoded
-- en PL/pgSQL y los almacena en `public.ubii_lending_rules` ('gamification_rules').
-- ============================================================================

BEGIN;

INSERT INTO public.ubii_lending_rules (id, payload, description) VALUES (
    'gamification_rules',
    '{
        "points_per_installment": 15,
        "max_score": 1000,
        "tiers": [
            {
                "id": "bronce",
                "label": "Nivel 1: Semilla",
                "limit": 50.00,
                "required_streak": 0,
                "min_score": 0,
                "description": "Línea de arranque para nuevos prestatarios."
            },
            {
                "id": "plata",
                "label": "Nivel 2: Crecimiento (Plata)",
                "limit": 150.00,
                "required_streak": 12,
                "min_score": 450,
                "description": "Requiere historial sólido de pagos puntuales."
            },
            {
                "id": "oro",
                "label": "Nivel 3: Consolidación (Oro)",
                "limit": 400.00,
                "required_streak": 24,
                "min_score": 650,
                "description": "Desbloquea tasas preferenciales y mayores plazos."
            },
            {
                "id": "platino",
                "label": "Nivel 4: Líder (Platino)",
                "limit": 1000.00,
                "required_streak": 48,
                "min_score": 850,
                "description": "Crédito premium de alta rotación."
            }
        ]
    }'::jsonb,
    'Reglas editables de gamificación: puntos por cuota, score máximo, requisitos y cupos por nivel.'
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Funcion de lectura publica para la PWA (LevelRoadmapModal)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_ubii_gamification_rules()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT payload
      FROM public.ubii_lending_rules
     WHERE id = 'gamification_rules'
     LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_ubii_gamification_rules() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_ubii_gamification_rules() TO anon, authenticated, service_role, postgres;

-- ----------------------------------------------------------------------------
-- approve_ubii_payment: ahora lee `gamification_rules` desde ubii_lending_rules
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

    v_amount_due NUMERIC;
    v_applied_to_principal NUMERIC;
    v_tolerance NUMERIC := 0.01;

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
    -- ------------------------------------------------------------------
    -- 1. Validar y bloquear pago
    -- ------------------------------------------------------------------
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
        RAISE EXCEPTION 'El pago no está en estado pendiente de revisión (estado actual: %).', v_payment.status;
    END IF;

    -- ------------------------------------------------------------------
    -- 2. Resolver y bloquear cuota
    -- ------------------------------------------------------------------
    IF v_payment.installment_id IS NOT NULL THEN
        SELECT * INTO v_installment
        FROM public.ubii_installments
        WHERE id = v_payment.installment_id AND loan_id = v_payment.loan_id
        FOR UPDATE;
    ELSE
        SELECT * INTO v_installment
        FROM public.ubii_installments
        WHERE loan_id = v_payment.loan_id AND status IN ('pending_review', 'due_soon', 'pending')
        ORDER BY installment_number ASC
        LIMIT 1
        FOR UPDATE;
    END IF;

    IF v_installment.id IS NULL THEN
        RAISE EXCEPTION 'No se encontró cuota pendiente para el crédito asociado al pago.';
    END IF;

    IF v_installment.status = 'paid' THEN
        RAISE EXCEPTION 'Esta cuota ya ha sido pagada previamente.';
    END IF;

    -- ------------------------------------------------------------------
    -- 3. Bloquear préstamo y línea de crédito
    -- ------------------------------------------------------------------
    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = v_payment.loan_id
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
        RAISE EXCEPTION 'Línea de crédito no encontrada.';
    END IF;

    -- ------------------------------------------------------------------
    -- 4. ACUMULACIÓN: el pago reduce el saldo pendiente de la cuota
    -- ------------------------------------------------------------------
    v_amount_due := GREATEST(0, COALESCE(v_installment.amount_due, v_installment.amount) - v_payment.amount);

    IF v_amount_due <= v_tolerance THEN
        v_amount_due := 0;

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
        UPDATE public.ubii_installments
        SET status = 'pending_review',
            amount_paid = COALESCE(amount_paid, 0) + v_payment.amount,
            amount_due = v_amount_due
        WHERE id = v_installment.id;
    END IF;

    -- ------------------------------------------------------------------
    -- 5. Estado del pago
    -- ------------------------------------------------------------------
    UPDATE public.ubii_payments
    SET status = 'approved',
        installment_id = v_installment.id,
        updated_at = NOW()
    WHERE id = p_payment_id;

    -- ------------------------------------------------------------------
    -- 6. Saldo del préstamo
    -- ------------------------------------------------------------------
    v_applied_to_principal := LEAST(
        v_payment.amount,
        GREATEST(0, COALESCE(v_installment.amount, 0) - COALESCE(v_installment.amount_paid, 0))
    );

    v_remaining_amount := GREATEST(0, v_loan.remaining_amount - v_applied_to_principal);
    UPDATE public.ubii_loans
    SET remaining_amount = v_remaining_amount,
        updated_at = NOW()
    WHERE id = v_loan.id;

    -- ------------------------------------------------------------------
    -- 7. El préstamo queda 'paid' solo si TODAS sus cuotas están saldadas
    -- ------------------------------------------------------------------
    SELECT NOT EXISTS (
        SELECT 1 FROM public.ubii_installments
        WHERE loan_id = v_loan.id
          AND (status != 'paid' OR COALESCE(amount_due, 0) > 0)
    ) INTO v_all_paid;

    IF v_all_paid THEN
        UPDATE public.ubii_loans
        SET status = 'paid',
            updated_at = NOW()
        WHERE id = v_loan.id;
    END IF;

    -- ------------------------------------------------------------------
    -- 8. GAMIFICACIÓN DINÁMICA DESDE ubii_lending_rules
    -- ------------------------------------------------------------------
    SELECT payload INTO v_rules
      FROM public.ubii_lending_rules
     WHERE id = 'gamification_rules';

    IF v_rules IS NOT NULL THEN
        v_points_per_inst := GREATEST(0, COALESCE((v_rules ->> 'points_per_installment')::INT, 15));
        v_max_score := GREATEST(100, COALESCE((v_rules ->> 'max_score')::INT, 1000));
        v_tiers := v_rules -> 'tiers';
    END IF;

    IF v_amount_due = 0 THEN
        v_new_streak := v_credit_line.payment_streak + 1;
        v_new_score := LEAST(v_max_score, v_credit_line.credit_score + v_points_per_inst);
    ELSE
        v_new_streak := v_credit_line.payment_streak;
        v_new_score := v_credit_line.credit_score;
    END IF;

    v_new_tier := v_credit_line.tier;
    v_new_limit := v_credit_line.total_limit;
    v_next_payments_to_tier := v_credit_line.payments_to_next_tier;

    IF v_amount_due = 0 AND v_tiers IS NOT NULL AND jsonb_typeof(v_tiers) = 'array' THEN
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
        v_new_available_limit := v_new_limit - v_new_active_loan;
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

    -- ------------------------------------------------------------------
    -- 9. Transacción de amortización
    -- ------------------------------------------------------------------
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
            'Nuevo límite de crédito desbloqueado: $' || v_new_limit,
            v_new_limit,
            true,
            NOW()
        );
    END IF;

    -- ------------------------------------------------------------------
    -- 10. Auditoría y notificación
    -- ------------------------------------------------------------------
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
            'legal_basis', 'Ley de Mensajes de Datos y Firmas Electrónicas G.O. 37.076'
        )
    );

    PERFORM public.create_ubii_notification(
        v_profile_id,
        CASE WHEN v_amount_due = 0
             THEN 'Cuota #' || v_installment.installment_number || ' Verificada y Aprobada'
             ELSE 'Pago Parcial Registrado - Cuota #' || v_installment.installment_number END,
        CASE WHEN v_amount_due = 0
             THEN 'Tu pago de $' || v_payment.amount || ' USD (Ref: ' || v_payment.reference_number
                  || ') ha sido aprobado. ¡+' || v_points_per_inst || ' Puntos de Score!'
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

    -- ------------------------------------------------------------------
    -- 11. Resultado enriquecido
    -- ------------------------------------------------------------------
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

COMMIT;
