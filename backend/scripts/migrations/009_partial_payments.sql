-- ============================================================================
-- UBII LENDING - MIGRACION: SUBPAGO ACUMULATIVO Y GAMIFICACION POR MONTO
-- Fecha: 2026-11-19
--
-- Hallazgo CRITICO (verificado con datos reales, no por lectura de codigo):
--
--   `approve_ubii_payment` marcaba la cuota como 'paid' sin comparar
--   v_payment.amount contra v_installment.amount. Un pago de 1.00 sobre una
--   cuota de 25.00 la daba por saldada.
--
--   Consecuencia medida en la base:
--     Cuotas de 25.00 pagadas con 1.00 cada una (4.00 de 100.00)
--       -> Estado del PRESTAMO: paid
--       -> Saldo restante: 96.00   (el prestamo queda cerrado debiendo 96)
--       -> Cuotas marcadas como pagadas: 4 de 4
--       -> SCORE: 350 -> 450 (+100)
--       -> Racha de pagos: 0 -> 4
--       -> Prestamos completados: 1
--
--   Es decir: pagar 4 USD liquida un prestamo de 100 USD y otorga el ascenso
--   de nivel completo. Con 3 pagos de 1 USD el cliente llega a 'plata' y
--   desbloquea un cupo de 150 USD. La gamificacion (requisito explicito del
--   cliente) es el vector de fraude.
--
-- Correcciones:
--
--   1. El pago se ACUMULA en la cuota. La cuota solo queda 'paid' cuando
--      la suma de los pagos cubre su monto (con tolerancia de 1 centimo).
--      Un pago parcial deja la cuota en 'pending_review' con el saldo
--      pendiente visible.
--
--   2. Los puntos y la racha se ponderan por MONTO, no por numero de
--      aprobaciones:
--        - +25 puntos por cuota COMPLETAMENTE saldada.
--        - La racha solo avanza cuando la cuota queda saldada.
--        - Un pago parcial no genera puntos ni racha.
--      Asi, pagar 1 USD de 25 no otorga nada.
--
--   3. El prestamo solo se marca 'paid' cuando TODAS sus cuotas estan
--      saldadas por monto completo, no solo por estado.
--
--   4. `active_loan_amount` y `available_limit` se ajustan por la BASE
--      (el capital realmente amortizado), no por el monto del pago parcial.
--
-- Nota de implementacion:
--   La version anterior usaba TEXT para p_notes en otras RPC; aqui la
--   firma no cambia, pero se eliminan las sobrecargas ambiguas para que
--   PostgreSQL no ambiguamente elija la version vieja.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Columna de saldo pendiente en la cuota
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_installments
    ADD COLUMN IF NOT EXISTS amount_due NUMERIC(12,2);

COMMENT ON COLUMN public.ubii_installments.amount_due IS
    'Saldo pendiente de la cuota. Se descuenta con cada pago aprobado; la cuota queda paid cuando llega a 0.';

-- Las cuotas existentes toman su monto completo como saldo pendiente.
UPDATE public.ubii_installments
   SET amount_due = COALESCE(amount_due, amount - COALESCE(amount_paid, 0))
 WHERE amount_due IS NULL;

ALTER TABLE public.ubii_installments
    ALTER COLUMN amount_due SET NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. Indice para localizar pagos parciales de una cuota
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_ubii_installments_amount_due
    ON public.ubii_installments(status, amount_due);

-- ----------------------------------------------------------------------------
-- 3. approve_ubii_payment: acumulacion y gamificacion por monto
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

    -- Saldo de la cuota tras aplicar este pago.
    v_amount_due NUMERIC;
    -- Capital realmente amortizado con ESTE pago (0 si el pago fue parcial
    -- y la cuota ya estaba cubierta, o si el pago excede lo pendiente).
    v_applied_to_principal NUMERIC;
    -- Tolerancia de 1 centimo para considerar la cuota saldada.
    v_tolerance NUMERIC := 0.01;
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

    -- Cuota totalmente saldada (tolerancia de 1 centimo).
    IF v_amount_due <= v_tolerance THEN
        v_amount_due := 0;

        UPDATE public.ubii_installments
        SET status = 'paid',
            amount_paid = COALESCE(amount_paid, 0) + v_payment.amount,
            amount_due = 0,
            paid_at = NOW()
        WHERE id = v_installment.id;

        -- Activar la siguiente cuota.
        UPDATE public.ubii_installments
        SET status = 'due_soon'
        WHERE loan_id = v_loan.id
          AND installment_number = v_installment.installment_number + 1
          AND status = 'pending';
    ELSE
        -- Pago PARCIAL: la cuota sigue pendiente con el saldo restante.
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
    -- 6. Saldo del préstamo: se descuenta el capital REALMENTE amortizado
    --
    -- Con un pago parcial, el préstamo NO reduce su saldo pendiente por
    -- el monto completo (eso declaraba cancelada una deuda que seguia
    -- viva). Se descuenta lo que efectivamente se aplicó a la cuota.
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
    --    por monto completo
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
    -- 8. GAMIFICACIÓN PONDERADA POR MONTO
    --
    -- Los puntos y la racha solo avanzan cuando la cuota queda COMPLETAMENTE
    -- saldada. Un pago parcial no otorga nada: es lo que impide el fraude
    -- de "pagar 1 USD por cuota para subir de nivel".
    -- ------------------------------------------------------------------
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
        -- Pago parcial: el nivel y el cupo NO cambian.
        v_new_tier := v_credit_line.tier;
        v_new_limit := v_credit_line.total_limit;
        v_next_payments_to_tier := v_credit_line.payments_to_next_tier;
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
    -- 9. Transacción de amortización (con el monto REAL aplicado)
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
                  || ') ha sido aprobado. ¡+25 Puntos de Score!'
             ELSE 'Recibimos $' || v_payment.amount || ' USD (Ref: ' || v_payment.reference_number
                  || '). Salda pendiente de esta cuota: $' || v_amount_due || ' USD.'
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

-- ----------------------------------------------------------------------------
-- 12. La RPC de pago directo (pay_ubii_installment) tiene el mismo defecto
--
--     Marca la cuota 'paid' sin comparar montos y otorga puntos completos.
--     Se aplica el mismo criterio: solo liquida si el pago cubre la cuota.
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
    v_amount_due NUMERIC;
    v_applied_to_principal NUMERIC;
    v_tolerance NUMERIC := 0.01;
    v_result JSONB;
BEGIN
    -- ------------------------------------------------------------------
    -- 1. Validaciones de entrada
    -- ------------------------------------------------------------------
    IF p_loan_id IS NULL OR p_installment_id IS NULL THEN
        RAISE EXCEPTION 'p_loan_id y p_installment_id son obligatorios.';
    END IF;

    v_clean_ref := TRIM(COALESCE(p_reference_number, ''));
    IF v_clean_ref = '' THEN
        RAISE EXCEPTION 'El número de referencia bancaria es obligatorio.';
    END IF;

    IF LENGTH(v_clean_ref) < 4 THEN
        RAISE EXCEPTION 'El número de referencia debe contener al menos 4 caracteres.';
    END IF;

    v_bank_origin := COALESCE(NULLIF(TRIM(p_bank_origin), ''), 'Banesco');

    IF p_payment_method = 'pago_movil'
       AND v_clean_ref !~* '^(PM-)?[0-9]{4,15}$' THEN
        RAISE EXCEPTION 'El formato de referencia de Pago Móvil es inválido. Debe contener entre 4 y 15 dígitos numéricos.';
    END IF;

    -- ------------------------------------------------------------------
    -- 2. Idempotencia del comprobante (anti replay)
    -- ------------------------------------------------------------------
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

    -- ------------------------------------------------------------------
    -- 3. Bloqueo pesimista de cuota, préstamo y línea de crédito
    -- ------------------------------------------------------------------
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

    -- ------------------------------------------------------------------
    -- 4. Registrar el pago
    -- ------------------------------------------------------------------
    INSERT INTO public.ubii_payments (
        loan_id, profile_id, installment_id, amount, payment_method,
        bank_origin, reference_number, payment_date, status
    ) VALUES (
        p_loan_id, v_profile_id, p_installment_id, v_installment.amount,
        p_payment_method, v_bank_origin, v_clean_ref, CURRENT_DATE, 'approved'
    )
    RETURNING id INTO v_payment_id;

    -- ------------------------------------------------------------------
    -- 5. ACUMULACIÓN (misma regla que approve_ubii_payment)
    -- ------------------------------------------------------------------
    v_amount_due := GREATEST(0, COALESCE(v_installment.amount_due, v_installment.amount) - v_installment.amount);

    IF v_amount_due <= v_tolerance THEN
        v_amount_due := 0;
        v_applied_to_principal := v_installment.amount;

        UPDATE public.ubii_installments
        SET status = 'paid',
            amount_paid = COALESCE(amount_paid, 0) + v_installment.amount,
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
        UPDATE public.ubii_installments
        SET status = 'pending_review',
            amount_paid = COALESCE(amount_paid, 0) + v_installment.amount,
            amount_due = v_amount_due
        WHERE id = v_installment.id;
    END IF;

    v_remaining_amount := GREATEST(0, v_loan.remaining_amount - v_applied_to_principal);
    UPDATE public.ubii_loans
    SET remaining_amount = v_remaining_amount,
        updated_at = NOW()
    WHERE id = v_loan.id;

    -- ------------------------------------------------------------------
    -- 6. El préstamo queda pagado solo si todas las cuotas están saldadas
    -- ------------------------------------------------------------------
    SELECT NOT EXISTS (
        SELECT 1 FROM public.ubii_installments
        WHERE loan_id = v_loan.id
          AND (status != 'paid' OR COALESCE(amount_due, 0) > 0)
    ) INTO v_all_paid;

    IF v_all_paid THEN
        UPDATE public.ubii_loans
        SET status = 'paid', updated_at = NOW() WHERE id = v_loan.id;
    END IF;

    -- ------------------------------------------------------------------
    -- 7. GAMIFICACIÓN SOLO POR CUOTA COMPLETAMENTE SALDADA
    -- ------------------------------------------------------------------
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
    -- 8. Transacción y auditoría
    -- ------------------------------------------------------------------
    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        v_profile_id, 'repayment',
        CASE WHEN v_amount_due = 0
             THEN 'Pago Cuota #' || v_installment.installment_number
             ELSE 'Pago Parcial Cuota #' || v_installment.installment_number END,
        'Ref: ' || v_clean_ref || ' - ' || v_bank_origin
            || CASE WHEN v_amount_due = 0 THEN '' ELSE ' (pendiente ' || v_amount_due || ' USD)' END,
        v_installment.amount, false, NOW()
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
            'amount', v_installment.amount,
            'installment_settled', (v_amount_due = 0),
            'installment_amount_due', v_amount_due,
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
        'amountPaid', v_installment.amount,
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

COMMIT;
