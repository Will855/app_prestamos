import pg from 'pg';
const { Pool } = pg;

const pool = new Pool({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });

const sql = `
CREATE OR REPLACE FUNCTION public.pay_ubii_installment(
    p_loan_id uuid,
    p_installment_id uuid,
    p_payment_method character varying,
    p_reference_number character varying,
    p_bank_origin character varying DEFAULT 'Banesco'::character varying
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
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
    v_result JSONB;
    v_payment_id UUID;
BEGIN
    SELECT * INTO v_installment
    FROM public.ubii_installments
    WHERE id = p_installment_id AND loan_id = p_loan_id
    FOR UPDATE;

    IF v_installment.id IS NULL THEN
        RAISE EXCEPTION 'Cuota no encontrada.';
    END IF;

    IF v_installment.status = 'paid' THEN
        RAISE EXCEPTION 'Esta cuota ya ha sido pagada previamente.';
    END IF;

    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = p_loan_id
    FOR UPDATE;

    v_profile_id := v_loan.profile_id;

    SELECT * INTO v_credit_line
    FROM public.ubii_credit_lines
    WHERE profile_id = v_profile_id
    FOR UPDATE;

    SELECT id INTO v_payment_id
    FROM public.ubii_payments
    WHERE loan_id = p_loan_id AND reference_number = p_reference_number
    LIMIT 1;

    IF v_payment_id IS NOT NULL THEN
        UPDATE public.ubii_payments
        SET status = 'approved',
            updated_at = NOW()
        WHERE id = v_payment_id;
    ELSE
        INSERT INTO public.ubii_payments (
            loan_id,
            profile_id,
            amount,
            payment_method,
            bank_origin,
            reference_number,
            status,
            updated_at
        ) VALUES (
            p_loan_id,
            v_profile_id,
            v_installment.amount,
            p_payment_method,
            p_bank_origin,
            p_reference_number,
            'approved',
            NOW()
        ) RETURNING id INTO v_payment_id;
    END IF;

    UPDATE public.ubii_installments
    SET status = 'paid',
        amount_paid = v_installment.amount,
        paid_at = NOW()
    WHERE id = p_installment_id;

    UPDATE public.ubii_installments
    SET status = 'due_soon'
    WHERE loan_id = p_loan_id
      AND installment_number = v_installment.installment_number + 1
      AND status = 'pending';

    UPDATE public.ubii_loans
    SET remaining_amount = GREATEST(0, remaining_amount - v_installment.amount),
        updated_at = NOW()
    WHERE id = p_loan_id;

    SELECT NOT EXISTS (
        SELECT 1 FROM public.ubii_installments
        WHERE loan_id = p_loan_id AND status != 'paid'
    ) INTO v_all_paid;

    IF v_all_paid THEN
        UPDATE public.ubii_loans
        SET status = 'paid',
            updated_at = NOW()
        WHERE id = p_loan_id;
    END IF;

    v_new_score := LEAST(1000, v_credit_line.credit_score + 15);
    
    IF v_credit_line.tier = 'bronce' AND (v_credit_line.payment_streak + 1) >= 3 THEN
        v_level_up := true;
        v_new_tier := 'plata';
        v_new_limit := 150.00;
    ELSIF v_credit_line.tier = 'plata' AND (v_credit_line.payment_streak + 1) >= 6 THEN
        v_level_up := true;
        v_new_tier := 'oro';
        v_new_limit := 400.00;
    ELSIF v_credit_line.tier = 'oro' AND (v_credit_line.payment_streak + 1) >= 10 THEN
        v_level_up := true;
        v_new_tier := 'platino';
        v_new_limit := 1000.00;
    ELSE
        v_new_tier := v_credit_line.tier;
        v_new_limit := v_credit_line.total_limit;
    END IF;

    UPDATE public.ubii_credit_lines
    SET available_limit = LEAST(v_new_limit, available_limit + v_installment.amount),
        active_loan_amount = GREATEST(0, active_loan_amount - v_installment.amount),
        total_limit = v_new_limit,
        tier = v_new_tier,
        credit_score = v_new_score,
        payment_streak = payment_streak + 1,
        payments_to_next_tier = GREATEST(0, payments_to_next_tier - 1),
        completed_loans_count = CASE WHEN v_all_paid THEN completed_loans_count + 1 ELSE completed_loans_count END,
        updated_at = NOW()
    WHERE id = v_credit_line.id;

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
        'Ref: ' || p_reference_number || ' - ' || p_bank_origin,
        v_installment.amount,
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

    PERFORM public.log_ubii_audit(
        'RECONCILE_PAYMENT',
        'payments',
        NULL,
        v_profile_id,
        'ubii_payments',
        v_payment_id,
        jsonb_build_object('status', 'pending_verification', 'installment_number', v_installment.installment_number),
        jsonb_build_object('status', 'approved', 'amount', v_installment.amount, 'new_score', v_new_score, 'streak', v_credit_line.payment_streak + 1),
        jsonb_build_object('reference_number', p_reference_number, 'bank_origin', p_bank_origin, 'method', p_payment_method, 'legal_framework', 'Ley de Mensajes de Datos y Firmas Electrónicas')
    );

    SELECT jsonb_build_object(
        'success', true,
        'paymentId', v_payment_id,
        'amountPaid', v_installment.amount,
        'allPaid', v_all_paid,
        'levelUp', v_level_up,
        'newTier', v_new_tier,
        'newLimit', v_new_limit,
        'newScore', v_new_score,
        'newStreak', v_credit_line.payment_streak + 1,
        'remainingAmount', GREATEST(0, v_loan.remaining_amount - v_installment.amount)
    ) INTO v_result;

    RETURN v_result;
END;
$function$;
`;

async function main() {
  try {
    await pool.query(sql);
    console.log('Successfully upgraded pay_ubii_installment!');
  } catch (err) {
    console.error('Migration error:', err);
  } finally {
    await pool.end();
  }
}

main();
