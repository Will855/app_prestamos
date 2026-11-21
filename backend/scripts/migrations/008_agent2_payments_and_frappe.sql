-- ============================================================================
-- MIGRATION: Agent 2 - Payments Review Workflow, Hardened Permissions & Frappe Sync
-- ============================================================================

BEGIN;

-- 1. Ensure frappe_loan_id column in public.ubii_loans
ALTER TABLE public.ubii_loans ADD COLUMN IF NOT EXISTS frappe_loan_id VARCHAR(100);
CREATE INDEX IF NOT EXISTS idx_ubii_loans_frappe_loan_id ON public.ubii_loans(frappe_loan_id);

-- 2. Constraints and columns in ubii_installments & ubii_payments
ALTER TABLE public.ubii_installments DROP CONSTRAINT IF EXISTS ubii_installments_status_check;
ALTER TABLE public.ubii_installments ADD CONSTRAINT ubii_installments_status_check 
    CHECK (status::text = ANY (ARRAY['pending'::text, 'due_soon'::text, 'pending_review'::text, 'paid'::text, 'overdue'::text]));

ALTER TABLE public.ubii_payments DROP CONSTRAINT IF EXISTS ubii_payments_status_check;
ALTER TABLE public.ubii_payments ADD CONSTRAINT ubii_payments_status_check 
    CHECK (status::text = ANY (ARRAY['pending_review'::text, 'pending_verification'::text, 'approved'::text, 'rejected'::text]));

ALTER TABLE public.ubii_payments ADD COLUMN IF NOT EXISTS installment_id UUID REFERENCES public.ubii_installments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_ubii_payments_installment_id ON public.ubii_payments(installment_id);

-- ----------------------------------------------------------------------------
-- 3. RPC: report_ubii_payment (Client Report of Pago Móvil / Transferencia)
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
AS $$
DECLARE
    v_installment RECORD;
    v_loan RECORD;
    v_profile_id UUID;
    v_clean_ref VARCHAR;
    v_bank_origin VARCHAR;
    v_amount NUMERIC;
    v_payment_id UUID;
    v_result JSONB;
BEGIN
    -- 1. Validaciones básicas
    IF p_loan_id IS NULL OR p_installment_id IS NULL THEN
        RAISE EXCEPTION 'p_loan_id y p_installment_id son requeridos.';
    END IF;

    v_clean_ref := TRIM(COALESCE(p_reference_number, ''));
    IF v_clean_ref = '' THEN
        RAISE EXCEPTION 'El número de referencia bancaria es obligatorio.';
    END IF;

    IF LENGTH(v_clean_ref) < 4 THEN
        RAISE EXCEPTION 'El número de referencia debe tener al menos 4 caracteres.';
    END IF;

    v_bank_origin := COALESCE(NULLIF(TRIM(p_bank_origin), ''), 'Banesco');

    -- 2. Verificar préstamo y autorización de usuario si auth.uid() existe
    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = p_loan_id;

    IF v_loan.id IS NULL THEN
        RAISE EXCEPTION 'Préstamo no encontrado.';
    END IF;

    v_profile_id := v_loan.profile_id;

    IF auth.uid() IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_profiles
            WHERE id = v_profile_id AND auth_user_id = auth.uid()
        ) THEN
            RAISE EXCEPTION 'No autorizado para reportar pagos de este crédito.';
        END IF;
    END IF;

    -- 3. Bloquear y validar cuota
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

    IF v_installment.status = 'pending_review' THEN
        RAISE EXCEPTION 'Esta cuota ya tiene un pago reportado en proceso de verificación.';
    END IF;

    -- 4. Resolver monto
    v_amount := COALESCE(p_amount, v_installment.amount);
    IF v_amount <= 0 THEN
        RAISE EXCEPTION 'El monto del pago debe ser mayor a cero.';
    END IF;

    -- 5. Anti-Replay: Validar que no exista ya esta referencia bancaria
    IF EXISTS (
        SELECT 1 FROM public.ubii_payments
        WHERE bank_origin = v_bank_origin AND reference_number = v_clean_ref
    ) THEN
        RAISE EXCEPTION 'Esta referencia bancaria (%) ya fue registrada previamente para el banco %.', v_clean_ref, v_bank_origin;
    END IF;

    -- 6. Insertar registro de pago en estado 'pending_review'
    INSERT INTO public.ubii_payments (
        loan_id,
        profile_id,
        installment_id,
        amount,
        payment_method,
        bank_origin,
        reference_number,
        payment_date,
        status,
        created_at,
        updated_at
    ) VALUES (
        p_loan_id,
        v_profile_id,
        p_installment_id,
        v_amount,
        COALESCE(p_payment_method, 'pago_movil'),
        v_bank_origin,
        v_clean_ref,
        CURRENT_DATE,
        'pending_review',
        NOW(),
        NOW()
    )
    RETURNING id INTO v_payment_id;

    -- 7. Actualizar la cuota a 'pending_review'
    UPDATE public.ubii_installments
    SET status = 'pending_review'
    WHERE id = p_installment_id;

    -- 8. Bitácora de auditoría y notificación al cliente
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
        'Hemos recibido tu comprobante (Ref: ' || v_clean_ref || '). Está siendo verificado por la Mesa de Control.',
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

    -- 9. Retornar confirmación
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
        'message', 'Reporte de pago recibido exitosamente. En proceso de verificación por la Mesa de Control.'
    ) INTO v_result;

    RETURN v_result;
END;
$$;


-- ----------------------------------------------------------------------------
-- 4. RPC: approve_ubii_payment (Backoffice / Mesa de Control Verification)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_ubii_payment(
    p_payment_id uuid,
    p_reviewer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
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
BEGIN
    -- 1. Validar y bloquear pago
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

    -- 2. Resolver y bloquear cuota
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

    -- 3. Bloquear préstamo y línea de crédito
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

    -- 4. Actualizar estado de pago a 'approved'
    UPDATE public.ubii_payments
    SET status = 'approved',
        installment_id = v_installment.id,
        updated_at = NOW()
    WHERE id = p_payment_id;

    -- 5. Actualizar cuota a 'paid'
    UPDATE public.ubii_installments
    SET status = 'paid',
        amount_paid = v_payment.amount,
        paid_at = NOW()
    WHERE id = v_installment.id;

    -- 6. Activar la siguiente cuota a 'due_soon' si estaba en 'pending'
    UPDATE public.ubii_installments
    SET status = 'due_soon'
    WHERE loan_id = v_loan.id
      AND installment_number = v_installment.installment_number + 1
      AND status = 'pending';

    -- 7. Actualizar saldo remanente del préstamo
    v_remaining_amount := GREATEST(0, v_loan.remaining_amount - v_payment.amount);
    UPDATE public.ubii_loans
    SET remaining_amount = v_remaining_amount,
        updated_at = NOW()
    WHERE id = v_loan.id;

    -- 8. Verificar si todas las cuotas del préstamo quedaron pagadas
    SELECT NOT EXISTS (
        SELECT 1 FROM public.ubii_installments
        WHERE loan_id = v_loan.id AND status != 'paid'
    ) INTO v_all_paid;

    IF v_all_paid THEN
        UPDATE public.ubii_loans
        SET status = 'paid',
            updated_at = NOW()
        WHERE id = v_loan.id;
    END IF;

    -- 9. Gamificación & Scoring (+25 pts por cuota aprobada)
    v_new_streak := v_credit_line.payment_streak + 1;
    v_new_score := LEAST(1000, v_credit_line.credit_score + 25);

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

    v_new_active_loan := GREATEST(0, v_credit_line.active_loan_amount - v_payment.amount);
    v_new_available_limit := LEAST(v_new_limit, v_credit_line.available_limit + v_payment.amount);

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

    -- 10. Registrar transacción de amortización
    INSERT INTO public.ubii_transactions (
        profile_id,
        type,
        title,
        description,
        amount,
        positive
    ) VALUES (
        v_profile_id,
        'repayment',
        'Pago Cuota #' || v_installment.installment_number,
        'Ref: ' || v_payment.reference_number || ' - ' || COALESCE(v_payment.bank_origin, 'Banesco'),
        v_payment.amount,
        false
    );

    IF v_level_up THEN
        INSERT INTO public.ubii_transactions (
            profile_id,
            type,
            title,
            description,
            amount,
            positive
        ) VALUES (
            v_profile_id,
            'level_up',
            '¡Ascenso a Nivel ' || UPPER(v_new_tier) || '!',
            'Nuevo límite de crédito desbloqueado: $' || v_new_limit,
            v_new_limit,
            true
        );
    END IF;

    -- 11. Auditoría inmutable y notificación push
    PERFORM public.log_ubii_audit(
        'APPROVE_PAYMENT',
        'payments',
        p_reviewer_id,
        v_profile_id,
        'ubii_payments',
        p_payment_id,
        jsonb_build_object('status', 'pending_review', 'installment_number', v_installment.installment_number),
        jsonb_build_object('status', 'approved', 'amount', v_payment.amount, 'new_score', v_new_score, 'streak', v_new_streak),
        jsonb_build_object(
            'reference_number', v_payment.reference_number,
            'bank_origin', v_payment.bank_origin,
            'frappe_loan_id', v_loan.frappe_loan_id,
            'legal_basis', 'Ley de Mensajes de Datos y Firmas Electrónicas G.O. 37.076'
        )
    );

    PERFORM public.create_ubii_notification(
        v_profile_id,
        'Cuota #' || v_installment.installment_number || ' Verificada y Aprobada',
        'Tu pago de $' || v_payment.amount || ' USD (Ref: ' || v_payment.reference_number || ') ha sido aprobado. ¡+25 Puntos de Score!',
        'payment',
        jsonb_build_object(
            'paymentId', p_payment_id,
            'loanId', v_loan.id,
            'installmentId', v_installment.id,
            'amountPaid', v_payment.amount,
            'referenceNumber', v_payment.reference_number,
            'frappeLoanId', v_loan.frappe_loan_id
        )
    );

    -- 12. Devolver objeto enriquecido con frappe_loan_id
    SELECT jsonb_build_object(
        'success', true,
        'paymentId', p_payment_id,
        'loanId', v_loan.id,
        'loanNumber', v_loan.loan_number,
        'frappeLoanId', v_loan.frappe_loan_id,
        'installmentId', v_installment.id,
        'installmentNumber', v_installment.installment_number,
        'amountPaid', v_payment.amount,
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


-- ----------------------------------------------------------------------------
-- 5. PERMISSIONS LOCKDOWN: REVOKE EXECUTE ON AUTO-LIQUIDATION & ADMIN RPCS
-- ----------------------------------------------------------------------------

-- Cerrar permisos en approve_ubii_payment (Solo backoffice/service_role/postgres)
REVOKE EXECUTE ON FUNCTION public.approve_ubii_payment(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_ubii_payment(uuid, uuid) TO service_role, postgres;

-- Cerrar permisos en pay_ubii_installment (Evita auto-liquidación directa desde anon/authenticated)
REVOKE EXECUTE ON FUNCTION public.pay_ubii_installment(uuid, uuid, varchar, varchar, varchar) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pay_ubii_installment(uuid, uuid, varchar, varchar, varchar) TO service_role, postgres;

-- Permisos en report_ubii_payment: clientes autenticados y backend pueden reportar pagos
REVOKE EXECUTE ON FUNCTION public.report_ubii_payment(uuid, uuid, varchar, varchar, numeric, varchar) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_ubii_payment(uuid, uuid, varchar, varchar, numeric, varchar) TO authenticated, service_role, postgres;

-- Cerrar permisos en approve_ubii_kyc y reject_ubii_kyc
--
-- La firma es VARCHAR, no TEXT: en PostgreSQL `text` y `varchar` son tipos
-- DISTINTOS, y un REVOKE sobre la firma equivocada aborta la migracion con
-- "function does not exist". Las migraciones 004 y 005 crean estas funciones
-- con VARCHAR.
REVOKE EXECUTE ON FUNCTION public.approve_ubii_kyc(uuid, varchar, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_ubii_kyc(uuid, varchar, uuid, integer) TO service_role, postgres;

REVOKE EXECUTE ON FUNCTION public.reject_ubii_kyc(uuid, varchar, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_ubii_kyc(uuid, varchar, uuid) TO service_role, postgres;

COMMIT;
