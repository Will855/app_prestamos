-- ============================================================================
-- UBII LENDING - MIGRACION 023: RECONCILIACION DE LA FUSION DE RAMIRO EN MAIN
-- Fecha: 2026-12-08
-- ----------------------------------------------------------------------------
-- Esta migracion cierra la fusion de la rama Will855/ramiro (migraciones
-- renumeradas 018..022) con la linea de main (013..017). Las dos ramas
-- definian los MISMOS objetos con versiones distintas, y como las migraciones
-- de ramiro se aplican DESPUES de las de main, las suyas habrian ganado.
-- Aqui se deja el estado final: la suma de las dos, no la eleccion de una.
--
--   1. validate_ubii_kyc_image: se restaura la version de main (015), que
--      acepta las rutas `storage://kyc-documents/<uuid>/<archivo>` que sube
--      la PWA al bucket privado. La 018 (ramiro) solo aceptaba base64 y
--      habria roto la subida de recaudos KYC.
--   2. approve_ubii_payment: version unica con la CONTABILIDAD de ramiro
--      (cuotas vencidas, saldo real de la cuota, cierre del prestamo a 0 y
--      available_limit nunca negativo) y la GAMIFICACION DINAMICA de main
--      (reglas `gamification_rules` de ubii_lending_rules).
--   3. pay_ubii_installment: version unica con los PAGOS PARCIALES y la
--      validacion de referencia de ramiro (019) y la gamificacion dinamica
--      de main (014).
--   4. report_ubii_payment: se devuelve EXECUTE a `authenticated` (lo tenian
--      desde la 008 y main lo mantiene) porque la RPC ya valida que el
--      llamante sea el dueno del credito. Es el fallback de la PWA cuando el
--      backend no responde.
--   5. Catalogo de permisos: se anade `gamification.manage`, el permiso que
--      exige el PUT /api/gamification/rules. Sin el, la pestana de reglas de
--      gamificacion de la mesa de control quedaria accesible a cualquier
--      operador con acceso a la mesa.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. validate_ubii_kyc_image: soporte de bucket privado (version de main)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_ubii_kyc_image(p_image TEXT, p_label TEXT)
RETURNS VOID
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_trimmed TEXT;
    v_len INTEGER;
    v_prefix TEXT;
BEGIN
    v_trimmed := TRIM(COALESCE(p_image, ''));
    IF v_trimmed = '' THEN
        RAISE EXCEPTION 'La imagen de % esta vacia.', p_label
            USING ERRCODE = '22023';
    END IF;

    -- Ruta segura hacia bucket privado kyc-documents (sin path traversal '..')
    IF v_trimmed LIKE 'storage://%' THEN
        IF v_trimmed ~ '^storage://kyc-documents/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$' THEN
            RETURN;
        END IF;
        RAISE EXCEPTION 'La ruta de almacenamiento de % no es valida.', p_label
            USING ERRCODE = '22023';
    END IF;

    v_len := LENGTH(v_trimmed);
    IF v_len > 1500000 THEN
        RAISE EXCEPTION
            'La imagen de % supera el limite permitido (% de bytes). Reduzca la resolucion o comprima la foto.',
            p_label,
            v_len
            USING ERRCODE = '22023';
    END IF;

    -- Rechazar SVG y formatos activos para evitar XSS almacenado
    v_prefix := LOWER(LEFT(v_trimmed, 40));
    IF v_prefix !~ '^data:image/(jpeg|jpg|png|webp);base64,' THEN
        RAISE EXCEPTION
            'La imagen de % no tiene un formato valido (se espera JPEG, PNG o WebP base64, o storage://kyc-documents/...).',
            p_label
            USING ERRCODE = '22023';
    END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. approve_ubii_payment: contabilidad de ramiro + gamificacion dinamica
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.approve_ubii_payment(UUID, UUID);

CREATE FUNCTION public.approve_ubii_payment(
    p_payment_id UUID,
    p_reviewer_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

    -- La cuota puede llegar vencida ('overdue'): sin ese estado el pago de una
    -- cuota vencida sin installment_id no encontraba cuota pendiente.
    IF v_payment.installment_id IS NOT NULL THEN
        SELECT * INTO v_installment
        FROM public.ubii_installments
        WHERE id = v_payment.installment_id AND loan_id = v_payment.loan_id
        FOR UPDATE;
    ELSE
        SELECT * INTO v_installment
        FROM public.ubii_installments
        WHERE loan_id = v_payment.loan_id
          AND status IN ('pending_review', 'overdue', 'due_soon', 'pending')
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

    -- Saldo pendiente REAL de la cuota (considera abonos parciales previos).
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
        -- Pago parcial: conserva 'overdue' si vencio; si no, vuelve a 'due_soon'.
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

    -- ------------------------------------------------------------------
    -- GAMIFICACION DINAMICA DESDE ubii_lending_rules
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
-- 3. pay_ubii_installment: pagos parciales de ramiro + gamificacion dinamica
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
SET search_path = public, pg_temp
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

    -- ------------------------------------------------------------------
    -- GAMIFICACION DINAMICA DESDE ubii_lending_rules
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

-- ----------------------------------------------------------------------------
-- 4. report_ubii_payment: EXECUTE para authenticated (fallback de la PWA)
--
--    La 018 (ramiro) se lo habia revocado. La RPC valida con
--    `ubii_caller_id()` que el llamante sea el dueno del credito, asi que
--    concederlo no abre ningun IDOR: solo evita que el fallback de la PWA
--    (cuando el backend no responde) falle con "permission denied".
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regprocedure('public.report_ubii_payment(uuid, uuid, varchar, varchar, numeric, varchar)') IS NOT NULL THEN
        GRANT EXECUTE ON FUNCTION public.report_ubii_payment(UUID, UUID, VARCHAR, VARCHAR, NUMERIC, VARCHAR) TO authenticated;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Catalogo de permisos: `gamification.manage`
--
--    El PUT /api/gamification/rules pasa a exigir este permiso. Por defecto lo
--    tienen quienes ya podian editar las reglas en main (admin via "*",
--    supervisor y analyst); el oficial de KYC y cobranza no.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_payload JSONB;
BEGIN
    SELECT payload INTO v_payload
      FROM public.ubii_lending_rules
     WHERE id = 'staff_permissions';

    IF v_payload IS NULL THEN
        RAISE NOTICE 'No existe la regla staff_permissions; nada que actualizar.';
        RETURN;
    END IF;

    v_payload := jsonb_set(
        v_payload,
        '{catalog,gamification.manage}',
        '"Editar las reglas de gamificacion (puntos, score maximo y niveles)"'::jsonb,
        true
    );

    IF jsonb_typeof(v_payload -> 'roles' -> 'supervisor') = 'array'
       AND NOT (v_payload -> 'roles' -> 'supervisor' ? 'gamification.manage') THEN
        v_payload := jsonb_set(
            v_payload,
            '{roles,supervisor}',
            (v_payload -> 'roles' -> 'supervisor') || '["gamification.manage"]'::jsonb,
            false
        );
    END IF;

    IF jsonb_typeof(v_payload -> 'roles' -> 'analyst') = 'array'
       AND NOT (v_payload -> 'roles' -> 'analyst' ? 'gamification.manage') THEN
        v_payload := jsonb_set(
            v_payload,
            '{roles,analyst}',
            (v_payload -> 'roles' -> 'analyst') || '["gamification.manage"]'::jsonb,
            false
        );
    END IF;

    UPDATE public.ubii_lending_rules
       SET payload = v_payload
     WHERE id = 'staff_permissions';
END $$;

COMMIT;
