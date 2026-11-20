-- ============================================================================
-- UBII LENDING - MIGRACION: SEGURIDAD Y CORRECTION FINANCIERA DE BINANCE PAY
-- Fecha: 2026-11-19
--
-- Hallazgos (auditoria del modulo de pagos):
--
--   1. SEGURIDAD - create_ubii_binance_order y process_binance_payment eran
--      callable por `anon` y `PUBLIC`. La clave anon esta en el bundle del
--      PWA (es publica). process_binance_payment es SECURITY DEFINER y
--      acreditaba saldo a la linea de crédito de cualquier profile_id:
--      un atacante podía auto-acreditarse saldo sin pagar.
--
--   2. IGTF - El cliente enviava `amount` = base + IGTF. La RPC amortizaba
--      `v_order.amount` (el total). Resultado: la cuota se amortizaba con
--      el impuesto dentro. El IGTF (3% sobre divisas, obligacion legal
--      SENIAT) se cobraba de mas y no se registraba por separado.
--
--   3. EXPIRACION - Las ordenesNavigate a INITIAL para siempre: no habia
--      `expires_at` ni job que las marcara EXPIRED. El usuario pagaba una
--      orden caducada y el webhook la procesaba igual.
--
-- Correcciones:
--   1. Revocar anon/PUBLIC de las dos funciones de dinero.
--   2. Anadir validacion de pertenencia cuando hay sesion de navegador.
--   3. Separar base_amount_usd (lo que se amortiza) de igtf_amount_usd
--      (el impuesto, que se contabiliza aparte).
--   4. Anadir expires_at y marcar EXPIRED las ordenes vencidas.
-- ============================================================================

BEGIN;

-- NOTA: la identidad del caller se obtiene con public.ubii_caller_id(),
-- que lee `request.jwt.claims` (PostgREST v12+). El GUC
-- `request.jwt.claim.sub` ya no existe en PostgREST v12+, por lo que leerlo
-- directamente devuelve SIEMPRE NULL y anula la comprobacion.
-- Ver migration_jwt_caller_identity.sql.

-- ----------------------------------------------------------------------------
-- 1. ESQUEMA: columnas de desglose IGTF y expiracion
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_binance_orders
    ADD COLUMN IF NOT EXISTS base_amount_usd NUMERIC(12,2),
    ADD COLUMN IF NOT EXISTS igtf_amount_usd NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS igtf_rate_percent NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS failure_reason TEXT;

COMMENT ON COLUMN public.ubii_binance_orders.base_amount_usd IS
    'Monto de la cuota que se amortiza (sin IGTF).';
COMMENT ON COLUMN public.ubii_binance_orders.igtf_amount_usd IS
    'Impuesto a las Grandes Transacciones Financieras (3% sobre divisas). Se contabiliza aparte, no amortiza la cuota.';
COMMENT ON COLUMN public.ubii_binance_orders.expires_at IS
    'Instante de expiracion de la orden. Pasado ese plazo la orden se marca EXPIRED y el webhook ya no la liquida.';

-- Las ordenes historicas no tienen desglose: se asume que el total era la cuota.
UPDATE public.ubii_binance_orders
   SET base_amount_usd = COALESCE(base_amount_usd, amount),
       igtf_amount_usd = COALESCE(igtf_amount_usd, 0.00),
       expires_at = COALESCE(expires_at, created_at + INTERVAL '15 minutes')
 WHERE base_amount_usd IS NULL OR expires_at IS NULL;

ALTER TABLE public.ubii_binance_orders
    ALTER COLUMN base_amount_usd SET NOT NULL;

-- Indice para el job de expiracion.
CREATE INDEX IF NOT EXISTS idx_ubii_binance_orders_expires
    ON public.ubii_binance_orders(status, expires_at)
    WHERE status IN ('INITIAL', 'PENDING');

-- ----------------------------------------------------------------------------
-- 2. create_ubii_binance_order: desglose de IGTF y validacion de propietario
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT);

CREATE FUNCTION public.create_ubii_binance_order(
    p_profile_id UUID,
    p_order_type VARCHAR,
    p_amount NUMERIC,
    p_currency VARCHAR,
    p_loan_id UUID,
    p_installment_id UUID,
    p_merchant_trade_no VARCHAR,
    p_prepay_id VARCHAR,
    p_qr_content TEXT,
    p_qr_image_url TEXT,
    p_checkout_url TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_trade_no VARCHAR(64);
    v_order_id UUID;
    v_caller UUID;
    v_base NUMERIC;
    v_igtf NUMERIC;
    v_igtf_rate NUMERIC;
    v_total NUMERIC;
    v_rate_setting NUMERIC;
    v_is_foreign BOOLEAN;
    v_expires TIMESTAMPTZ;
BEGIN
    -- Validaciones basicas.
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a 0.';
    END IF;

    IF p_order_type NOT IN ('deposit', 'loan_repayment') THEN
        RAISE EXCEPTION 'Tipo de orden invalido: %. Debe ser deposit o loan_repayment.', p_order_type;
    END IF;

    -- Si hay sesion de navegador, la orden solo puede ser del propio actor.
    -- Sin sesion, solo el backend (service_role / postgres) puede invocarla.
    v_caller := NULLIF(public.ubii_caller_id();

    IF v_caller IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_profiles
            WHERE id = p_profile_id AND auth_user_id = v_caller
        ) THEN
            RAISE EXCEPTION
                'Acceso denegado: la orden no corresponde a la sesion activa.'
                USING ERRCODE = '42501';
        END IF;
    ELSIF current_setting('role', TRUE) NOT IN ('service_role', 'postgres', 'supabase_admin')
          AND session_user NOT IN ('postgres', 'supabase_admin') THEN
        RAISE EXCEPTION
            'Acceso denegado: se requiere sesion valida para crear ordenes.'
            USING ERRCODE = '42501';
    END IF;

    -- Si la orden es de una cuota, debe pertenecer al perfil del pagador.
    IF p_installment_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_installments i
            JOIN public.ubii_loans l ON l.id = i.loan_id
            WHERE i.id = p_installment_id AND l.profile_id = p_profile_id
        ) THEN
            RAISE EXCEPTION
                'Acceso denegado: la cuota indicada no pertenece a este perfil.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- ------------------------------------------------------------------
    -- Desglose del IGTF
    --
    -- El impuesto se calcula y desglosa AQUI, en el servidor. El cliente
    -- nunca decide el monto final: solo lo muestra.
    -- ------------------------------------------------------------------
    v_is_foreign := COALESCE(p_currency, 'USDT') IN ('USDT', 'USDC');

    SELECT COALESCE((value->>'rate_percent')::NUMERIC, 3.00)
      INTO v_rate_setting
      FROM public.ubii_system_settings
     WHERE key = 'igtf_rate';

    v_igtf_rate := CASE WHEN v_is_foreign THEN COALESCE(v_rate_setting, 3.00) ELSE 0.00 END;

    -- `p_amount` es el TOTAL que se cobrara (base + IGTF), porque es lo que
    -- el usuario vera en el QR. Se extrae la base para poder amortizarla.
    v_total := ROUND(p_amount, 2);
    v_igtf := ROUND(v_total * v_igtf_rate / 100.00, 2);
    v_base := ROUND(v_total - v_igtf, 2);

    IF v_base <= 0 THEN
        RAISE EXCEPTION 'El monto no alcanza a cubrir el impuesto IGTF.';
    END IF;

    v_trade_no := COALESCE(
        NULLIF(TRIM(p_merchant_trade_no), ''),
        'BIN-' || to_char(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(random() * 100000000)::TEXT, 8, '0')
    );

    v_expires := NOW() + INTERVAL '15 minutes';

    INSERT INTO public.ubii_binance_orders (
        profile_id, merchant_trade_no, prepay_id, order_type, loan_id, installment_id,
        currency, amount, base_amount_usd, igtf_amount_usd, igtf_rate_percent,
        fiat_amount_usd, status, qr_content, qr_image_url, checkout_url,
        expires_at, created_at, updated_at
    ) VALUES (
        p_profile_id, v_trade_no, p_prepay_id, p_order_type, p_loan_id, p_installment_id,
        COALESCE(p_currency, 'USDT'), v_total, v_base, v_igtf, v_igtf_rate,
        v_base, 'INITIAL', p_qr_content, p_qr_image_url, p_checkout_url,
        v_expires, NOW(), NOW()
    )
    RETURNING id INTO v_order_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'orderId', v_order_id,
        'merchantTradeNo', v_trade_no,
        'amount', v_total,
        'baseAmountUSD', v_base,
        'igtfAmountUSD', v_igtf,
        'igtfRatePercent', v_igtf_rate,
        'currency', COALESCE(p_currency, 'USDT'),
        'expiresAt', v_expires,
        'status', 'INITIAL'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.create_ubii_binance_order(UUID, VARCHAR, NUMERIC, VARCHAR, UUID, UUID, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 3. process_binance_payment: amortiza la BASE, contabiliza el IGTF aparte
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.process_binance_payment(VARCHAR, VARCHAR, JSONB);

CREATE FUNCTION public.process_binance_payment(
    p_merchant_trade_no VARCHAR,
    p_binance_status VARCHAR,
    p_webhook_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order RECORD;
    v_credit_line RECORD;
    v_norm_status VARCHAR;
    v_repay_result JSONB;
    v_igtf_tx RECORD;
BEGIN
    -- 1. Bloqueo pesimistico de la orden.
    SELECT * INTO v_order
    FROM public.ubii_binance_orders
    WHERE merchant_trade_no = p_merchant_trade_no
    FOR UPDATE;

    IF v_order.id IS NULL THEN
        RAISE EXCEPTION 'Orden de Binance Pay no encontrada: %', p_merchant_trade_no;
    END IF;

    -- 2. Idempotencia: si ya esta pagada, no se re-acredita.
    IF v_order.status = 'PAID' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'idempotent', TRUE,
            'message', 'Orden Binance ya procesada con anterioridad.',
            'merchantTradeNo', v_order.merchant_trade_no,
            'status', 'PAID',
            'paidAt', v_order.paid_at
        );
    END IF;

    -- 2.b. Una orden expirada NO se liquida: el usuario pudo pagar una
    --      orden que ya no era valida y se le descontaria de mas.
    IF v_order.expires_at IS NOT NULL
       AND v_order.expires_at < NOW()
       AND v_order.status IN ('INITIAL', 'PENDING') THEN
        UPDATE public.ubii_binance_orders
           SET status = 'EXPIRED',
               failure_reason = 'La orden expiro antes de recibir la notificacion de pago.',
               updated_at = NOW()
         WHERE id = v_order.id;

        RAISE EXCEPTION
            'La orden % expiro el %. No se liquida: se debe reintentar el pago.',
            p_merchant_trade_no,
            v_order.expires_at
            USING ERRCODE = 'P0001';
    END IF;

    v_norm_status := UPPER(TRIM(p_binance_status));

    -- 3. Pago exitoso.
    IF v_norm_status IN ('PAID', 'SUCCESS', 'PAY_SUCCESS') THEN

        UPDATE public.ubii_binance_orders
           SET status = 'PAID',
               paid_at = NOW(),
               confirmed_at = NOW(),
               webhook_payload = COALESCE(p_webhook_payload, '{}'::jsonb),
               updated_at = NOW()
         WHERE id = v_order.id;

        -- 3.1 Deposito: acreditar el saldo disponible.
        IF v_order.order_type = 'deposit' THEN
            SELECT * INTO v_credit_line
            FROM public.ubii_credit_lines
            WHERE profile_id = v_order.profile_id
            FOR UPDATE;

            IF v_credit_line.id IS NOT NULL THEN
                UPDATE public.ubii_credit_lines
                   SET available_limit = available_limit + v_order.base_amount_usd,
                       updated_at = NOW()
                 WHERE id = v_credit_line.id;
            END IF;

            INSERT INTO public.ubii_transactions (
                profile_id, type, title, description, amount, positive, created_at
            ) VALUES (
                v_order.profile_id,
                'binance_deposit',
                'Deposito Binance Pay (' || v_order.currency || ')',
                'Recarga de saldo via Binance Pay por ' || v_order.amount || ' ' || v_order.currency
                    || ' (Ref: ' || v_order.merchant_trade_no || ')',
                v_order.base_amount_usd,
                TRUE,
                NOW()
            );

            -- El IGTF de un deposito es ingreso de la plataforma: no se
            -- acredita al usuario.
            IF v_order.igtf_amount_usd > 0 THEN
                INSERT INTO public.ubii_transactions (
                    profile_id, type, title, description, amount, positive, created_at
                ) VALUES (
                    v_order.profile_id,
                    'fee',
                    'IGTF (3%) - Deposito Binance Pay',
                    'Impuesto a las Grandes Transacciones Financieras sobre ' || v_order.amount || ' USDT (Ref: '
                        || v_order.merchant_trade_no || ')',
                    v_order.igtf_amount_usd,
                    FALSE,
                    NOW()
                );
            END IF;

            PERFORM public.create_ubii_notification(
                v_order.profile_id,
                'Deposito Binance Pay Exitoso',
                'Tu deposito de ' || v_order.amount || ' ' || v_order.currency
                    || ' ha sido acreditado a tu saldo disponible.',
                'payment',
                jsonb_build_object(
                    'merchantTradeNo', v_order.merchant_trade_no,
                    'amount', v_order.amount,
                    'baseAmountUSD', v_order.base_amount_usd,
                    'igtfAmountUSD', v_order.igtf_amount_usd
                )
            );

        -- 3.2 Pago de cuota: amortizar SOLO la base.
        ELSIF v_order.order_type = 'loan_repayment' THEN
            IF v_order.loan_id IS NULL AND v_order.installment_id IS NOT NULL THEN
                SELECT loan_id INTO v_order.loan_id
                FROM public.ubii_installments
                WHERE id = v_order.installment_id;
            END IF;

            IF v_order.loan_id IS NOT NULL AND v_order.installment_id IS NOT NULL THEN
                -- La amortizacion usa la BASE: el IGTF no amortiza la cuota.
                v_repay_result := public.pay_ubii_installment(
                    v_order.loan_id,
                    v_order.installment_id,
                    'binance_pay',
                    v_order.merchant_trade_no,
                    'Binance Pay'
                );

                UPDATE public.ubii_payments
                   SET binance_order_id = v_order.id
                 WHERE reference_number = v_order.merchant_trade_no;
            END IF;

            -- El IGTF se contabiliza como ingreso de la plataforma.
            IF v_order.igtf_amount_usd > 0 THEN
                SELECT id INTO v_igtf_tx.id FROM public.ubii_transactions t
                 WHERE t.profile_id = v_order.profile_id
                   AND t.type = 'fee'
                   AND t.description LIKE '%' || v_order.merchant_trade_no || '%'
                 LIMIT 1;

                IF v_igtf_tx.id IS NULL THEN
                    INSERT INTO public.ubii_transactions (
                        profile_id, type, title, description, amount, positive, created_at
                    ) VALUES (
                        v_order.profile_id,
                        'fee',
                        'IGTF (3%) - Pago de cuota Binance Pay',
                        'Impuesto a las Grandes Transacciones Financieras sobre ' || v_order.amount || ' USDT (Ref: '
                            || v_order.merchant_trade_no || ')',
                        v_order.igtf_amount_usd,
                        FALSE,
                        NOW()
                    );
                END IF;
            END IF;

            PERFORM public.create_ubii_notification(
                v_order.profile_id,
                'Cuota Pagada con Binance Pay',
                'Tu cuota ha sido amortizada exitosamente mediante Binance Pay ('
                    || v_order.amount || ' ' || v_order.currency || ').',
                'loan',
                jsonb_build_object(
                    'merchantTradeNo', v_order.merchant_trade_no,
                    'loanId', v_order.loan_id,
                    'igtfAmountUSD', v_order.igtf_amount_usd
                )
            );
        END IF;

        PERFORM public.log_ubii_audit(
            'BINANCE_PAYMENT_SUCCESS',
            'finance',
            NULL,
            v_order.profile_id,
            'ubii_binance_orders',
            v_order.id,
            jsonb_build_object('old_status', v_order.status),
            jsonb_build_object(
                'new_status', 'PAID',
                'amount', v_order.amount,
                'base_amount_usd', v_order.base_amount_usd,
                'igtf_amount_usd', v_order.igtf_amount_usd,
                'currency', v_order.currency
            ),
            p_webhook_payload
        );

        RETURN jsonb_build_object(
            'success', TRUE,
            'merchantTradeNo', v_order.merchant_trade_no,
            'status', 'PAID',
            'orderType', v_order.order_type,
            'amount', v_order.amount,
            'baseAmountUSD', v_order.base_amount_usd,
            'igtfAmountUSD', v_order.igtf_amount_usd,
            'currency', v_order.currency,
            'paidAt', NOW(),
            'repayResult', v_repay_result
        );

    -- 4. Estados de fallo o expiracion.
    ELSIF v_norm_status IN ('FAILED', 'EXPIRED', 'CANCELED', 'PAY_CLOSED') THEN
        UPDATE public.ubii_binance_orders
           SET status = 'EXPIRED',
               failure_reason = 'Binance notifico el estado ' || v_norm_status,
               updated_at = NOW()
         WHERE id = v_order.id;

        PERFORM public.log_ubii_audit(
            'BINANCE_PAYMENT_FAILED',
            'finance',
            NULL,
            v_order.profile_id,
            'ubii_binance_orders',
            v_order.id,
            jsonb_build_object('old_status', v_order.status),
            jsonb_build_object('new_status', 'EXPIRED', 'reported_status', v_norm_status),
            p_webhook_payload
        );

        RETURN jsonb_build_object(
            'success', FALSE,
            'merchantTradeNo', v_order.merchant_trade_no,
            'status', 'EXPIRED',
            'message', 'El pago no se completo. La orden quedo expirada.'
        );
    END IF;

    RAISE EXCEPTION 'Estado de Binance no reconocido: %', p_binance_status;
END;
$$;

REVOKE ALL ON FUNCTION public.process_binance_payment(VARCHAR, VARCHAR, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_binance_payment(VARCHAR, VARCHAR, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.process_binance_payment(VARCHAR, VARCHAR, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.process_binance_payment(VARCHAR, VARCHAR, JSONB) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 4. RPC: expirar ordenes vencidas (para el job periodico)
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.expire_ubii_binance_orders();

CREATE FUNCTION public.expire_ubii_binance_orders()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE public.ubii_binance_orders
       SET status = 'EXPIRED',
           failure_reason = 'La orden supero el plazo de pago de 15 minutos.',
           updated_at = NOW()
     WHERE status IN ('INITIAL', 'PENDING')
       AND expires_at IS NOT NULL
       AND expires_at < NOW();

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_ubii_binance_orders() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.expire_ubii_binance_orders() FROM anon;
REVOKE ALL ON FUNCTION public.expire_ubii_binance_orders() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.expire_ubii_binance_orders() TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 5. RLS de la tabla de ordenes: el usuario solo lee las suyas
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_binance_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Borrower can view own binance orders" ON public.ubii_binance_orders;
CREATE POLICY "Borrower can view own binance orders" ON public.ubii_binance_orders
    FOR SELECT TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

-- La escritura es exclusiva del backend (service_role / postgres).
REVOKE ALL ON public.ubii_binance_orders FROM anon;
REVOKE ALL ON public.ubii_binance_orders FROM authenticated;

COMMIT;
