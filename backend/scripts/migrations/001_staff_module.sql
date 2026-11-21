-- ============================================================================
-- UBII LENDING - MIGRACION: MODULO DE PERSONAL (PRESTAMISTA)
-- Fecha: 2026-11-18
-- Descripcion:
--   1. ubii_branches      : sucursales / agencias del prestamista
--   2. ubii_staff         : identidad del prestamista (bounded context aparte
--                            del prestatario, con su propio rol y permisos)
--   3. ubii_staff_sessions: bitacora de acciones del prestamista
--   4. ubii_loans.staff_id / assigned_by : autoria del desembolso
--   5. RPC prestamista: cartera, morosidad, conciliacion y pago en campo
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SUCURSALES
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ubii_branches (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code          VARCHAR(20) NOT NULL UNIQUE,
    name          VARCHAR(120) NOT NULL,
    region        VARCHAR(80),
    address       TEXT,
    phone         VARCHAR(25),
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.ubii_branches IS 'Sucursales y agencias del prestamista Ubii.';

-- ----------------------------------------------------------------------------
-- 2. PERSONAL (PRESTAMISTA)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ubii_staff (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_user_id      UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    email             VARCHAR(120) NOT NULL UNIQUE,
    full_name         VARCHAR(120) NOT NULL,
    cedula_type       VARCHAR(2) NOT NULL DEFAULT 'V',
    cedula_number     VARCHAR(15) NOT NULL UNIQUE,
    phone             VARCHAR(25),
    -- analyst    : prestamista que origina, analiza y cobra su cartera
    -- supervisor : mesa de control (KYC, conciliacion, ajustes de cupo)
    -- collector  : cobranza en campo
    -- admin      : administrador de la plataforma
    role             VARCHAR(30) NOT NULL DEFAULT 'analyst',
    branch_id        UUID REFERENCES public.ubii_branches(id) ON DELETE SET NULL,
    status           VARCHAR(20) NOT NULL DEFAULT 'active',
    commission_rate  NUMERIC(5,4) NOT NULL DEFAULT 0.0000,
    daily_cash_limit NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ubii_staff_role_check
        CHECK (role::text = ANY (ARRAY['analyst','supervisor','collector','admin'])),
    CONSTRAINT ubii_staff_status_check
        CHECK (status::text = ANY (ARRAY['active','suspended','inactive'])),
    CONSTRAINT ubii_staff_commission_check
        CHECK (commission_rate >= 0 AND commission_rate <= 1)
);

COMMENT ON TABLE public.ubii_staff IS
    'Personal del prestamista Ubii. Contexto acotado independiente de ubii_profiles.';
COMMENT ON COLUMN public.ubii_staff.commission_rate IS
    'Comision que el prestamista obtiene sobre el capital colocado (0.0000 a 1.0000).';

CREATE INDEX IF NOT EXISTS idx_ubii_staff_role   ON public.ubii_staff(role);
CREATE INDEX IF NOT EXISTS idx_ubii_staff_branch ON public.ubii_staff(branch_id);
CREATE INDEX IF NOT EXISTS idx_ubii_staff_status ON public.ubii_staff(status);

-- ----------------------------------------------------------------------------
-- 3. BITACORA DE ACCIONES DEL PERSONAL
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ubii_staff_sessions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id      UUID NOT NULL REFERENCES public.ubii_staff(id) ON DELETE CASCADE,
    branch_id     UUID REFERENCES public.ubii_branches(id) ON DELETE SET NULL,
    action        VARCHAR(60) NOT NULL,
    entity_type   VARCHAR(50),
    entity_id     UUID,
    details       JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address    VARCHAR(45),
    user_agent    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ubii_staff_sessions_staff
    ON public.ubii_staff_sessions(staff_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ubii_staff_sessions_action
    ON public.ubii_staff_sessions(action, created_at DESC);

-- ----------------------------------------------------------------------------
-- 4. AUTORIA DEL DESEMBOLSO
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_loans
    ADD COLUMN IF NOT EXISTS staff_id UUID REFERENCES public.ubii_staff(id) ON DELETE SET NULL;
ALTER TABLE public.ubii_loans
    ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES public.ubii_staff(id) ON DELETE SET NULL;
ALTER TABLE public.ubii_loans
    ADD COLUMN IF NOT EXISTS disbursed_at TIMESTAMPTZ;
ALTER TABLE public.ubii_loans
    ADD COLUMN IF NOT EXISTS disbursement_channel VARCHAR(30);
ALTER TABLE public.ubii_loans
    ADD COLUMN IF NOT EXISTS field_collected_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_ubii_loans_staff_id ON public.ubii_loans(staff_id);

COMMENT ON COLUMN public.ubii_loans.staff_id IS 'Prestamista responsable de la cartera del credito.';
COMMENT ON COLUMN public.ubii_loans.disbursement_channel IS
    'pago_movil | transferencia | efectivo_campo | binance_usdt';

-- ----------------------------------------------------------------------------
-- 5. PAGOS EN CAMPO (COBRANZA PRESENCIAL)
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_payments
    ADD COLUMN IF NOT EXISTS collected_by UUID REFERENCES public.ubii_staff(id) ON DELETE SET NULL;
ALTER TABLE public.ubii_payments
    ADD COLUMN IF NOT EXISTS collection_method VARCHAR(30);
ALTER TABLE public.ubii_payments
    ADD COLUMN IF NOT EXISTS field_notes TEXT;

COMMENT ON COLUMN public.ubii_payments.collected_by IS 'Personal que registro la cobranza.';
COMMENT ON COLUMN public.ubii_payments.collection_method IS
    'pago_movil | transferencia | efectivo_campo | binance_usdt | zelle';

-- ----------------------------------------------------------------------------
-- 6. RPC: CARTERA ASIGNADA AL PRESTAMISTA
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ubii_staff_portfolio(p_staff_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_staff RECORD;
    v_result JSONB;
BEGIN
    SELECT * INTO v_staff FROM public.ubii_staff WHERE id = p_staff_id;

    IF v_staff.id IS NULL THEN
        RAISE EXCEPTION 'Personal no encontrado.';
    END IF;

    v_result := jsonb_build_object(
        'portfolio', jsonb_build_object(
            'totalLoans',       (SELECT COUNT(*) FROM public.ubii_loans WHERE staff_id = p_staff_id),
            'activeLoans',      (SELECT COUNT(*) FROM public.ubii_loans WHERE staff_id = p_staff_id AND status = 'active'),
            'overdueLoans',     (SELECT COUNT(*) FROM public.ubii_loans WHERE staff_id = p_staff_id AND status = 'overdue'),
            'paidLoans',        (SELECT COUNT(*) FROM public.ubii_loans WHERE staff_id = p_staff_id AND status = 'paid'),
            'disbursedAmount',  COALESCE((SELECT SUM(amount) FROM public.ubii_loans WHERE staff_id = p_staff_id), 0),
            'outstandingAmount',COALESCE((SELECT SUM(remaining_amount) FROM public.ubii_loans WHERE staff_id = p_staff_id AND status IN ('active','overdue')), 0),
            'collectedAmount',  COALESCE((SELECT SUM(amount) FROM public.ubii_payments WHERE collected_by = p_staff_id AND status = 'approved'), 0)
        ),
        'today', jsonb_build_object(
            'disbursedToday', COALESCE((SELECT SUM(amount) FROM public.ubii_loans
                                          WHERE staff_id = p_staff_id
                                            AND date(disbursed_at) = CURRENT_DATE), 0),
            'collectedToday', COALESCE((SELECT SUM(amount) FROM public.ubii_payments
                                          WHERE collected_by = p_staff_id
                                            AND status = 'approved'
                                            AND date(payment_date) = CURRENT_DATE), 0),
            'pendingReconciliation', (SELECT COUNT(*) FROM public.ubii_payments
                                       WHERE collected_by = p_staff_id
                                         AND status IN ('pending_review','pending_verification'))
        )
    );

    RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC: DESEMBOLSO CON AUTORIA DEL PRESTAMISTA
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.request_ubii_loan_staff(
    p_profile_id           UUID,
    p_amount               NUMERIC,
    p_term_weeks           INTEGER,
    p_bank_account_id      UUID,
    p_disbursement_method  VARCHAR DEFAULT 'pago_movil',
    p_disbursement_bank    VARCHAR DEFAULT '0102',
    p_staff_id             UUID DEFAULT NULL,
    p_assigned_by          UUID DEFAULT NULL,
    p_channel              VARCHAR DEFAULT 'pago_movil',
    p_idempotency_key      VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_credit_line   RECORD;
    v_loan_id       UUID;
    v_loan_number   VARCHAR(30);
    v_bank          RECORD;
    v_weekly        NUMERIC;
    v_due_date      DATE;
    v_result        JSONB;
    i               INT;
    v_interest      NUMERIC := 0;
    v_total         NUMERIC;
BEGIN
    -- Idempotencia: la misma clave devuelve el mismo prestamo, sin duplicar.
    IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) != '' THEN
        SELECT id INTO v_loan_id FROM public.ubii_loans WHERE idempotency_key = TRIM(p_idempotency_key);
        IF v_loan_id IS NOT NULL THEN
            SELECT loan_number INTO v_loan_number FROM public.ubii_loans WHERE id = v_loan_id;
            RETURN jsonb_build_object(
                'success', true, 'idempotent', true,
                'loanId', v_loan_id, 'loanNumber', v_loan_number
            );
        END IF;
    END IF;

    SELECT * INTO v_credit_line
      FROM public.ubii_credit_lines
     WHERE profile_id = p_profile_id
     FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Linea de credito no encontrada.';
    END IF;

    IF v_credit_line.status <> 'active' THEN
        RAISE EXCEPTION 'La linea de credito esta %s.', v_credit_line.status;
    END IF;

    IF p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a cero.';
    END IF;

    IF v_credit_line.available_limit < p_amount THEN
        RAISE EXCEPTION 'Monto solicitado ($%) excede el credito disponible ($%).',
            p_amount, v_credit_line.available_limit;
    END IF;

    IF EXISTS (SELECT 1 FROM public.ubii_loans WHERE profile_id = p_profile_id AND status IN ('active','overdue')) THEN
        RAISE EXCEPTION 'El prestatario ya tiene un credito en curso.';
    END IF;

    -- Destino de desembolso verificado por el prestamista.
    SELECT * INTO v_bank FROM public.ubii_bank_accounts WHERE id = p_bank_account_id AND profile_id = p_profile_id;
    IF v_bank.id IS NULL THEN
        RAISE EXCEPTION 'La cuenta bancaria de desembolso no pertenece al prestatario.';
    END IF;

    -- Interes segun nivel crediticio (matriz de la arquitectura).
    v_interest := CASE v_credit_line.tier
        WHEN 'bronce'  THEN 0.00
        WHEN 'plata'   THEN 0.035
        WHEN 'oro'     THEN 0.020
        ELSE 0.010
    END;

    v_total := ROUND(p_amount * (1 + v_interest), 2);

    v_loan_number := 'UBI-' || TO_CHAR(NOW(), 'YYMM') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');

    INSERT INTO public.ubii_loans (
        loan_number, profile_id, amount, interest_rate, platform_fee,
        total_amount, remaining_amount, term_weeks,
        disbursement_method, disbursement_bank, disbursement_phone,
        status, idempotency_key, staff_id, assigned_by,
        disbursed_at, disbursement_channel, bank_account_id,
        disbursement_account_number, disbursement_reference
    ) VALUES (
        v_loan_number, p_profile_id, p_amount, v_interest, 0.00,
        v_total, v_total, p_term_weeks,
        p_disbursement_method, p_disbursement_bank, v_bank.phone,
        'active', p_idempotency_key, p_staff_id, p_assigned_by,
        NOW(), p_channel, v_bank.id,
        v_bank.account_number, NULL
    )
    RETURNING id INTO v_loan_id;

    -- Calendario de cuotas semanal.
    v_weekly := ROUND(v_total / p_term_weeks, 2);
    FOR i IN 1..p_term_weeks LOOP
        v_due_date := CURRENT_DATE + (i * 7);
        IF i = p_term_weeks THEN
            v_weekly := v_total - (v_weekly * (p_term_weeks - 1));
        END IF;

        INSERT INTO public.ubii_installments (
            loan_id, installment_number, total_installments,
            due_date, amount, amount_paid, status
        ) VALUES (
            v_loan_id, i, p_term_weeks, v_due_date, v_weekly, 0.00,
            CASE WHEN i = 1 THEN 'due_soon' ELSE 'pending' END
        );
    END LOOP;

    -- Linea de credito: se descuenta el capitalKIN disbursado.
    UPDATE public.ubii_credit_lines
       SET available_limit = available_limit - p_amount,
           active_loan_amount = active_loan_amount + p_amount,
           updated_at = NOW()
     WHERE id = v_credit_line.id;

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive
    ) VALUES (
        p_profile_id, 'disbursement', 'Desembolso Otorgado',
        'Credito ' || v_loan_number || ' - ' || p_disbursement_method,
        p_amount, TRUE
    );

    SELECT jsonb_build_object(
        'success', TRUE,
        'loanId', v_loan_id,
        'loanNumber', v_loan_number,
        'amount', p_amount,
        'totalAmount', v_total,
        'interestRate', v_interest,
        'termWeeks', p_term_weeks,
        'weeklyInstallment', v_weekly
    ) INTO v_result;

    RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: COBRANZA EN CAMPO (PAGO EN EFECTIVO REGISTRADO POR EL PRESTAMISTA)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.record_ubii_field_collection(
    p_payment_id        UUID,
    p_staff_id          UUID,
    p_amount            NUMERIC,
    p_method            VARCHAR DEFAULT 'efectivo_campo',
    p_notes             TEXT DEFAULT NULL,
    p_reference         VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_result JSONB;
BEGIN
    IF p_staff_id IS NULL THEN
        RAISE EXCEPTION 'El prestamista es obligatorio.';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a cero.';
    END IF;

    -- Se delega al flujo de aprobacion estandar para que la amortizacion,
    -- el scoring y la gamification se apliquen igual que en una conciliacion
    -- de mesa de control.
    v_result := public.approve_ubii_payment(p_payment_id, p_staff_id);

    UPDATE public.ubii_payments
       SET collected_by = p_staff_id,
           collection_method = p_method,
           field_notes = p_notes,
           reference_number = COALESCE(p_reference, reference_number)
     WHERE id = p_payment_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'paymentId', p_payment_id,
        'collectedBy', p_staff_id,
        'method', p_method,
        'amount', p_amount,
        'detail', v_result
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. RLS DEL MODULO DE PERSONAL
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_staff     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_branches  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_staff_sessions ENABLE ROW LEVEL SECURITY;

-- El personal solo ve su propio registro.
DROP POLICY IF EXISTS "Staff can view own record" ON public.ubii_staff;
CREATE POLICY "Staff can view own record" ON public.ubii_staff
    FOR SELECT TO authenticated
    USING (auth_user_id = auth.uid() OR auth.role() = 'service_role');

-- Las sucursales son datos de referencia consultables por el personal autenticado.
DROP POLICY IF EXISTS "Authenticated can view branches" ON public.ubii_branches;
CREATE POLICY "Authenticated can view branches" ON public.ubii_branches
    FOR SELECT TO authenticated
    USING (auth.role() = 'service_role' OR auth.uid() IS NOT NULL);

-- El backend (service_role / postgres) es el unico que escribe la bitacora.
DROP POLICY IF EXISTS "Service role manages staff sessions" ON public.ubii_staff_sessions;
CREATE POLICY "Service role manages staff sessions" ON public.ubii_staff_sessions
    FOR ALL TO service_role
    USING (TRUE) WITH CHECK (TRUE);

-- ----------------------------------------------------------------------------
-- 10. ENDURECIMIENTO DEL CONTEXTO DE PRESTATARIO
-- ----------------------------------------------------------------------------

-- Las politicas existentes usan "OR (auth.uid() IS NULL)", lo que abre la puerta
-- a cualquier peticion sin sesion (la clave anon es publica en el bundle).
-- Se reemplazan por politicas que exigen sesion activa y pertenencia.
DROP POLICY IF EXISTS "Users can view own loans" ON public.ubii_loans;
DROP POLICY IF EXISTS "Users can only view their own loans" ON public.ubii_loans;
DROP POLICY IF EXISTS "Borrower can view own loans" ON public.ubii_loans;

CREATE POLICY "Borrower can view own loans" ON public.ubii_loans
    FOR SELECT TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can view own installments" ON public.ubii_installments;
DROP POLICY IF EXISTS "Users can only view installments of their own loans" ON public.ubii_installments;
DROP POLICY IF EXISTS "Borrower can view own installments" ON public.ubii_installments;

CREATE POLICY "Borrower can view own installments" ON public.ubii_installments
    FOR SELECT TO authenticated
    USING (loan_id IN (
        SELECT l.id FROM public.ubii_loans l
          JOIN public.ubii_profiles p ON p.id = l.profile_id
         WHERE p.auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can view own payments" ON public.ubii_payments;
DROP POLICY IF EXISTS "Borrower can view own payments" ON public.ubii_payments;

CREATE POLICY "Borrower can view own payments" ON public.ubii_payments
    FOR SELECT TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can view own transactions" ON public.ubii_transactions;
DROP POLICY IF EXISTS "Users can only view their own transactions" ON public.ubii_transactions;
DROP POLICY IF EXISTS "Borrower can view own transactions" ON public.ubii_transactions;

CREATE POLICY "Borrower can view own transactions" ON public.ubii_transactions
    FOR SELECT TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can view own credit line" ON public.ubii_credit_lines;
DROP POLICY IF EXISTS "Users can only view their own credit line" ON public.ubii_credit_lines;
DROP POLICY IF EXISTS "Borrower can view own credit line" ON public.ubii_credit_lines;

CREATE POLICY "Borrower can view own credit line" ON public.ubii_credit_lines
    FOR SELECT TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can view own profile" ON public.ubii_profiles;
DROP POLICY IF EXISTS "Users can only view their own profile" ON public.ubii_profiles;
DROP POLICY IF EXISTS "Borrower can view own profile" ON public.ubii_profiles;

CREATE POLICY "Borrower can view own profile" ON public.ubii_profiles
    FOR SELECT TO authenticated
    USING (auth_user_id = auth.uid());

DROP POLICY IF EXISTS "Users can view own notifications" ON public.ubii_notifications;
DROP POLICY IF EXISTS "Borrower can view own notifications" ON public.ubii_notifications;

CREATE POLICY "Borrower can view own notifications" ON public.ubii_notifications
    FOR SELECT TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can update read status of own notifications" ON public.ubii_notifications;
DROP POLICY IF EXISTS "Borrower can update read status of own notifications" ON public.ubii_notifications;

CREATE POLICY "Borrower can update read status of own notifications" ON public.ubii_notifications
    FOR UPDATE TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can manage own bank accounts" ON public.ubii_bank_accounts;
DROP POLICY IF EXISTS "Borrower can manage own bank accounts" ON public.ubii_bank_accounts;

CREATE POLICY "Borrower can manage own bank accounts" ON public.ubii_bank_accounts
    FOR ALL TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can view own kyc" ON public.ubii_kyc_verifications;
DROP POLICY IF EXISTS "Borrower can view own kyc" ON public.ubii_kyc_verifications;

CREATE POLICY "Borrower can view own kyc" ON public.ubii_kyc_verifications
    FOR SELECT TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can view own binance orders" ON public.ubii_binance_orders;
DROP POLICY IF EXISTS "Borrower can view own binance orders" ON public.ubii_binance_orders;

CREATE POLICY "Borrower can view own binance orders" ON public.ubii_binance_orders
    FOR SELECT TO authenticated
    USING (profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Users can view relevant audit logs" ON public.ubii_audit_logs;
DROP POLICY IF EXISTS "Borrower can view own audit trail" ON public.ubii_audit_logs;

CREATE POLICY "Borrower can view own audit trail" ON public.ubii_audit_logs
    FOR SELECT TO authenticated
    USING (target_profile_id IN (
        SELECT id FROM public.ubii_profiles WHERE auth_user_id = auth.uid()
    ));

-- El acceso directo a tablas sensibles desde el navegador queda cerrado:
-- el navegador solo habla con el backend, que es quien aplica las reglas.
REVOKE ALL ON public.ubii_profiles        FROM anon;
REVOKE ALL ON public.ubii_credit_lines     FROM anon;
REVOKE ALL ON public.ubii_loans            FROM anon;
REVOKE ALL ON public.ubii_installments     FROM anon;
REVOKE ALL ON public.ubii_payments         FROM anon;
REVOKE ALL ON public.ubii_transactions     FROM anon;
REVOKE ALL ON public.ubii_bank_accounts    FROM anon;
REVOKE ALL ON public.ubii_kyc_verifications FROM anon;
REVOKE ALL ON public.ubii_audit_logs       FROM anon;
REVOKE ALL ON public.ubii_notifications    FROM anon;
REVOKE ALL ON public.ubii_binance_orders   FROM anon;
REVOKE ALL ON public.ubii_staff            FROM anon;
REVOKE ALL ON public.ubii_branches         FROM anon;

-- Las funciones que mueven dinero o mutan estado no se exponen al navegador.
-- Se revokan por firma exacta; se aplica con DO $$ para tolerar firmas ausentes.
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT p.oid::regprocedure AS sig
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.proname IN (
                 'request_ubii_loan',
                 'transfer_ubii_balance',
                 'fulfill_ubii_payment_request',
                 'approve_ubii_payment',
                 'pay_ubii_installment',
                 'approve_ubii_kyc',
                 'reject_ubii_kyc'
           )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig);
    END LOOP;
END $$;

COMMIT;
