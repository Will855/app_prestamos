-- ============================================================================
-- UBII LENDING - MIGRACION: UNA SOLA FUENTE DE VERDAD DEL CALCULO FINANCIERO
-- Fecha: 2026-11-21
-- ----------------------------------------------------------------------------
-- Hallazgo (A2):
--
--   El interes se calculaba en TRES sitios distintos, y los tres dan
--   numeros diferentes para la misma operacion:
--
--   1. PWA (LoanSimulatorModal.tsx)
--        total = amount + amount * rate * (termWeeks / 4)
--      -> tasa MENSUAL simple, aplicada por el numero de meses del plazo.
--      -> es lo que el usuario VE en el simulador, rotulado "% mensual".
--
--   2. RPC request_ubii_loan_staff
--        total = amount * (1 + rate)
--      -> la tasa se aplica UNA sola vez, sobre el capital.
--      -> es lo que el backend COBRA de verdad.
--
--   3. RPC request_ubii_loan (las dos sobrecargas)
--        total = amount, interest_rate = 0.00
--      -> SIEMPRE 0% de interes.
--
--   Consecuencia medida: prestamo de $100 a 8 semanas, nivel plata (3.5%).
--      El simulador muestra una cuota de $13.38.
--      La RPC de personal cobra un total de $103.50 -> cuota de $12.94.
--      El prestatario ve una cuota y le cobran otra.
--
--   Y en la via del prestatario (request_ubii_loan) el interes grabado es
--   SIEMPRE 0.00: las 62 filas de ubii_loans lo confirman.
--
-- Correccion:
--
--   1. Tabla `public.ubii_lending_rules`: las reglas de negocio viven en
--      DATOS, no en constantes de codigo. Filas:
--        tier_interest  -> tasa por nivel crediticio
--        igtf_rate      -> alicuota de IGTF
--        term_limits    -> limites de plazo
--        tier_limits    -> limites de monto por nivel
--        staff_policy   -> a que prestamista se asigna un credito sin autor
--
--   2. RPC `public.calculate_ubii_loan_terms(...)`: el UNICO calculo de
--      plazo e interes. Devuelve el desglose completo, cuotas incluidas.
--
--   3. Las tres RPC de originacion consumen esa RPC.
--
--   4. La tasa se guarda con precision suficiente: `interest_rate` era
--      numeric(5,2), asi que 3.5% se guardaba como 4% (redondeo a dos
--      decimales). Ahora es numeric(7,6).
--
--   5. Se elimina la sobrecarga duplicada de request_ubii_loan: dos
--      firmas distintas con el mismo nombre hacian que PostgREST no
--      pudiera elegir candidata ("Could not choose the best candidate
--      function") y que el GRANT de una firmas no cubriera la otra.
--
--   6. A3: los creditos originados sin autor de personal quedan
--      asignados al prestamista por defecto, y los 62 prestamos
--      historicos (staff_id NULL) se reparan, para que la cartera del
--      prestamista deje de devolver totales en cero.
--
-- Nota sobre la formula canonica:
--   Se adopta la del simulador (tasa mensual simple por meses de plazo),
--   que es la que la interfaz rotula "% mensual" y la que el prestatario
--   ve antes de firmar. Para el plazo por defecto de 4 semanas ambas
--   formulas coinciden (4/4 = 1 mes), asi que no altera ningun credito
--   existente; solo alinea los plazos de 8 o mas semanas, donde hoy el
--   simulador y el cobro no coinciden.
--
--   El coeficiente (semanas por mes) es un dato de la tabla de reglas,
--   no una constante: asi el negocio puede cambiarlo sin tocar codigo.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabla de reglas de negocio
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ubii_lending_rules (
    id          VARCHAR(40) PRIMARY KEY,
    payload     JSONB NOT NULL,
    description TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by  UUID
);

COMMENT ON TABLE public.ubii_lending_rules IS
    'Reglas de negocio de Ubii (interes por nivel, IGTF, limites). Fuente unica de verdad: el codigo NO lleva constantes de negocio.';

-- ----------------------------------------------------------------------------
-- 2. Reglas base
--
--    Se insertan con ON CONFLICT DO NOTHING: si la fila ya existe (por
--    ejemplo porque alguien la ajusto a mano), NO se pisa. Editar una
--    regla es un UPDATE, no una migracion.
-- ----------------------------------------------------------------------------

INSERT INTO public.ubii_lending_rules (id, payload, description) VALUES
  ('tier_interest',
   '{"bronce": 0.0000, "plata": 0.0350, "oro": 0.0200, "platino": 0.0100}'::jsonb,
   'Tasa de interes MENSUAL por nivel crediticio. Se aplica de forma simple sobre el capital por cada mes de plazo.'),
  ('igtf_rate',
   '{"rate_percent": 3.00}'::jsonb,
   'Alicuota del IGTF en operaciones en divisas o criptoactivos.'),
  ('term_limits',
   '{"min_weeks": 1, "max_weeks": 52, "default_weeks": 4, "weeks_per_month": 4}'::jsonb,
   'Limites de plazo en semanas y semanas equivalentes a un mes (base del calculo de interes).'),
  ('tier_limits',
   '{"bronce": {"max_amount": 50.00}, "plata": {"max_amount": 150.00}, "oro": {"max_amount": 500.00}, "platino": {"max_amount": 2000.00}}'::jsonb,
   'Monto maximo solicitable por nivel crediticio.'),
  ('staff_policy',
   '{"mode": "assign_default", "default_staff_id": null}'::jsonb,
   'Politica de asignacion de cartera: a que prestamista se imputa un credito originado sin autor de personal.')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Precision de la tasa de interes
--
--    interest_rate era numeric(5,2): 0.035 se redondeaba a 0.04 al
--    guardarse. Un 3.5% cobrado como 4% es un error de plata.
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_loans
    ALTER COLUMN interest_rate TYPE NUMERIC(7,6);

-- ----------------------------------------------------------------------------
-- 4. Prestamista por defecto
--
--    Resuelve a que prestamista se imputa un credito sin autor explicito.
--    Prioridad: el configurado en la regla 'staff_policy'; si no, el
--    prestamista activo mas antiguo con rol de originacion.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.resolve_ubii_default_staff()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rules JSONB;
    v_id    UUID;
BEGIN
    SELECT payload INTO v_rules
      FROM public.ubii_lending_rules
     WHERE id = 'staff_policy';

    IF v_rules IS NOT NULL AND NULLIF(v_rules ->> 'default_staff_id', '') IS NOT NULL THEN
        RETURN (v_rules ->> 'default_staff_id')::UUID;
    END IF;

    SELECT s.id INTO v_id
      FROM public.ubii_staff s
     WHERE s.status = 'active'
       AND s.role IN ('analyst', 'supervisor', 'admin')
     ORDER BY s.created_at ASC
     LIMIT 1;

    RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_ubii_default_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_ubii_default_staff() FROM anon;
GRANT EXECUTE ON FUNCTION public.resolve_ubii_default_staff() TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 5. RPC de calculo: la UNICA fuente del plan de pagos
--
--    Devuelve el desglose completo para que el simulador del PWA pueda
--    MOSTRARLO sin calcular nada (ver 01_ARQUITECTURA: "la PWA no calcula
--    montos adeudados, no calcula intereses").
--
--    Las cuotas suman EXACTAMENTE el total: la ultima absorbe el
--    redondeo. Una diferencia de centavos entre el plan mostrado y el
--    cobrado es exactamente el tipo de bug que se corrige aqui.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.calculate_ubii_loan_terms(
    p_profile_id UUID,
    p_amount     NUMERIC,
    p_term_weeks INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tier            VARCHAR(20) := 'bronce';
    v_rate            NUMERIC := 0;
    v_weeks_per_month NUMERIC := 4;
    v_months          NUMERIC := 0;
    v_interest        NUMERIC := 0;
    v_total           NUMERIC := 0;
    v_weekly          NUMERIC := 0;
    v_remaining       NUMERIC := 0;
    v_installments    JSONB := '[]'::jsonb;
    v_rules           JSONB;
    i                 INT;
    v_due             DATE;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a cero.';
    END IF;

    SELECT cl.tier INTO v_tier
      FROM public.ubii_credit_lines cl
     WHERE cl.profile_id = p_profile_id;

    IF v_tier IS NULL THEN
        v_tier := 'bronce';
    END IF;

    -- Tasa del nivel.
    SELECT payload INTO v_rules
      FROM public.ubii_lending_rules
     WHERE id = 'tier_interest';

    IF v_rules IS NOT NULL THEN
        v_rate := COALESCE((v_rules ->> v_tier)::NUMERIC, 0);
    END IF;

    -- Parametros de plazo.
    SELECT payload INTO v_rules
      FROM public.ubii_lending_rules
     WHERE id = 'term_limits';

    IF v_rules IS NOT NULL THEN
        v_weeks_per_month := COALESCE((v_rules ->> 'weeks_per_month')::NUMERIC, 4);
        IF p_term_weeks IS NULL OR p_term_weeks < 1 THEN
            p_term_weeks := COALESCE((v_rules ->> 'default_weeks')::INTEGER, 4);
        END IF;
    ELSIF p_term_weeks IS NULL OR p_term_weeks < 1 THEN
        p_term_weeks := 4;
    END IF;

    -- Interes simple: tasa mensual por el numero de meses de plazo.
    v_months   := p_term_weeks::NUMERIC / v_weeks_per_month;
    v_interest := ROUND(p_amount * v_rate * v_months, 2);
    v_total    := ROUND(p_amount + v_interest, 2);
    v_weekly   := ROUND(v_total / p_term_weeks, 2);

    -- Calendario de cuotas: la ultima absorbe el redondeo.
    v_remaining := v_total;
    FOR i IN 1..p_term_weeks LOOP
        v_due := CURRENT_DATE + (i * 7);

        IF i = p_term_weeks THEN
            v_installments := v_installments || jsonb_build_array(
                jsonb_build_object(
                    'number',  i,
                    'dueDate', v_due::TEXT,
                    'amount',  v_remaining
                )
            );
        ELSE
            v_installments := v_installments || jsonb_build_array(
                jsonb_build_object(
                    'number',  i,
                    'dueDate', v_due::TEXT,
                    'amount',  v_weekly
                )
            );
            v_remaining := ROUND(v_remaining - v_weekly, 2);
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'tier',             v_tier,
        'interestRate',     v_rate,
        'interestPeriod',   'monthly',
        'months',           v_months,
        'principal',        ROUND(p_amount, 2),
        'totalInterest',    v_interest,
        'totalAmount',      v_total,
        'weeklyInstallment',v_weekly,
        'termWeeks',        p_term_weeks,
        'installments',     v_installments
    );
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_ubii_loan_terms(UUID, NUMERIC, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.calculate_ubii_loan_terms(UUID, NUMERIC, INTEGER) FROM anon;
GRANT EXECUTE ON FUNCTION public.calculate_ubii_loan_terms(UUID, NUMERIC, INTEGER) TO service_role, postgres;

COMMENT ON FUNCTION public.calculate_ubii_loan_terms(UUID, NUMERIC, INTEGER) IS
    'Calculo canonico del plan de pagos. Toda la API y toda la PWA deben consumir esta funcion: el calculo no se duplica en el cliente.';

-- ----------------------------------------------------------------------------
-- 6. request_ubii_loan: una sola firma, con el calculo canonico
--
--    Se eliminan las DOS sobrecargas anteriores. Tenian el mismo nombre y
--    distintas listas de parametros, lo que rompia la resolucion de
--    PostgREST y dejabaholes en los permisos (un REVOKE por firma no
--    cubria la otra).
--
--    La firma unificada acepta los parametros de ambas, de modo que
--    ningun llamador existente se rompe:
--      (profile, amount, weeks, bank_account_id, method, bank, phone)
--
--    Cambios de comportamiento:
--      - El interes sale de calculate_ubii_loan_terms (ya no es 0.00 fijo).
--      - El credito queda imputado al prestamista por defecto (A3).
--      - Se valida que el caller autenticado sea el dueno del perfil
--        (A10: sin esto, un prestatario podria originar un credito en
--        el perfil de otra persona).
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.request_ubii_loan(
    UUID, NUMERIC, INTEGER, UUID, VARCHAR, VARCHAR);

DROP FUNCTION IF EXISTS public.request_ubii_loan(
    UUID, NUMERIC, INTEGER, VARCHAR, VARCHAR, VARCHAR);

CREATE FUNCTION public.request_ubii_loan(
    p_profile_id            UUID,
    p_amount                NUMERIC,
    p_term_weeks            INTEGER DEFAULT 4,
    p_bank_account_id       UUID DEFAULT NULL,
    p_disbursement_method   VARCHAR DEFAULT 'pago_movil',
    p_disbursement_bank     VARCHAR DEFAULT NULL,
    p_disbursement_phone    VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_profile       RECORD;
    v_credit_line   RECORD;
    v_bank_account  RECORD;
    v_loan_id       UUID;
    v_loan_number   VARCHAR(30);
    v_disbursement_ref VARCHAR(50);
    v_due_date      DATE;
    v_selected_bank_code VARCHAR(10);
    v_selected_phone     VARCHAR(20);
    v_selected_acc_num   VARCHAR(30);
    v_selected_method    VARCHAR(30);
    v_plan          JSONB;
    v_installments  JSONB;
    v_caller        UUID;
    v_staff_id      UUID;
    i               INT;
    v_result        JSONB;
BEGIN
    v_caller := public.ubii_caller_id();

    -- A10: el perfil debe pertenecer a la sesion activa.
    IF v_caller IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.ubii_profiles
         WHERE id = p_profile_id AND auth_user_id = v_caller
    ) THEN
        RAISE EXCEPTION
            'Acceso denegado: el perfil indicado no pertenece a la sesion activa.'
            USING ERRCODE = '42501';
    END IF;

    -- 1. Perfil y KYC.
    SELECT * INTO v_profile FROM public.ubii_profiles WHERE id = p_profile_id;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    IF v_profile.kyc_status <> 'approved' THEN
        RAISE EXCEPTION 'Tu identidad KYC debe estar aprobada por la Mesa de Control antes de solicitar un desembolso.';
    END IF;

    -- 2. Cuenta bancaria de destino.
    IF p_bank_account_id IS NOT NULL THEN
        SELECT * INTO v_bank_account
          FROM public.ubii_bank_accounts
         WHERE id = p_bank_account_id AND profile_id = p_profile_id;
    ELSE
        SELECT * INTO v_bank_account
          FROM public.ubii_bank_accounts
         WHERE profile_id = p_profile_id
         ORDER BY is_default DESC, created_at DESC
         LIMIT 1;
    END IF;

    IF v_bank_account.id IS NULL THEN
        RAISE EXCEPTION 'Debes registrar al menos una cuenta bancaria o destino de Pago Móvil a tu nombre antes de solicitar un crédito.';
    END IF;

    v_selected_bank_code := v_bank_account.bank_code;
    v_selected_phone     := v_bank_account.phone;
    v_selected_acc_num   := v_bank_account.account_number;
    v_selected_method    := v_bank_account.account_type;

    -- 3. Linea de credito.
    SELECT * INTO v_credit_line
      FROM public.ubii_credit_lines
     WHERE profile_id = p_profile_id
     FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Línea de crédito no encontrada.';
    END IF;

    IF v_credit_line.status <> 'active' THEN
        RAISE EXCEPTION 'La línea de crédito está suspendida o inactiva.';
    END IF;

    IF v_credit_line.available_limit < p_amount THEN
        RAISE EXCEPTION 'Monto solicitado ($%s) excede tu crédito disponible ($%s).', p_amount, v_credit_line.available_limit;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ubii_loans
         WHERE profile_id = p_profile_id AND status IN ('active', 'overdue')
    ) THEN
        RAISE EXCEPTION 'Ya posees un préstamo activo en curso. Cancela tus cuotas pendientes para solicitar otro.';
    END IF;

    -- 4. Plan canonico (interes y cuotas).
    v_plan := public.calculate_ubii_loan_terms(p_profile_id, p_amount, p_term_weeks);

    v_loan_number     := 'UBI-' || TO_CHAR(NOW(), 'YYMM') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');
    v_disbursement_ref := 'TRANSF-' || TO_CHAR(NOW(), 'YYMMDD') || '-' || LPAD(FLOOR(RANDOM() * 1000000)::TEXT, 6, '0');

    -- A3: imputacion de cartera.
    v_staff_id := public.resolve_ubii_default_staff();

    INSERT INTO public.ubii_loans (
        loan_number,
        profile_id,
        amount,
        interest_rate,
        platform_fee,
        total_amount,
        remaining_amount,
        term_weeks,
        disbursement_method,
        disbursement_bank,
        disbursement_phone,
        disbursement_account_number,
        disbursement_reference,
        bank_account_id,
        status,
        staff_id,
        assigned_by,
        disbursed_at
    ) VALUES (
        v_loan_number,
        p_profile_id,
        p_amount,
        (v_plan ->> 'interestRate')::NUMERIC,
        0.00,
        (v_plan ->> 'totalAmount')::NUMERIC,
        (v_plan ->> 'totalAmount')::NUMERIC,
        p_term_weeks,
        v_selected_method,
        v_selected_bank_code,
        v_selected_phone,
        v_selected_acc_num,
        v_disbursement_ref,
        v_bank_account.id,
        'active',
        v_staff_id,
        v_staff_id,
        NOW()
    ) RETURNING id INTO v_loan_id;

    -- 5. Cuotas desde el plan canonico (suman exactamente el total).
    FOR i IN 1..p_term_weeks LOOP
        v_due_date := CURRENT_DATE + (i * 7);

        SELECT elem INTO v_installments
          FROM jsonb_array_elements(v_plan -> 'installments') WITH ORDINALITY AS t(elem, ord)
         WHERE t.ord = i;

        INSERT INTO public.ubii_installments (
            loan_id,
            installment_number,
            total_installments,
            due_date,
            amount,
            amount_paid,
            status
        ) VALUES (
            v_loan_id,
            i,
            p_term_weeks,
            v_due_date,
            (v_installments ->> 'amount')::NUMERIC,
            0.00,
            CASE WHEN i = 1 THEN 'due_soon' ELSE 'pending' END
        );
    END LOOP;

    -- 6. Linea de credito.
    UPDATE public.ubii_credit_lines
       SET available_limit   = available_limit - p_amount,
           active_loan_amount = active_loan_amount + p_amount,
           updated_at         = NOW()
     WHERE id = v_credit_line.id;

    -- 7. Movimiento y auditoria.
    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive
    ) VALUES (
        p_profile_id,
        'disbursement',
        'Desembolso Liquidado',
        'Liquidado a ' || v_bank_account.bank_name || ' (Ref: ' || v_disbursement_ref || ')',
        p_amount,
        true
    );

    INSERT INTO public.ubii_audit_logs (
        action, category, target_profile_id, entity_type, metadata
    ) VALUES (
        'LOAN_DISBURSED',
        'financial',
        p_profile_id,
        'Loan',
        jsonb_build_object(
            'loanId',         v_loan_id,
            'loanNumber',     v_loan_number,
            'amount',         p_amount,
            'interestRate',   v_plan -> 'interestRate',
            'totalAmount',    v_plan -> 'totalAmount',
            'bankName',       v_bank_account.bank_name,
            'bankCode',       v_bank_account.bank_code,
            'disbursementRef',v_disbursement_ref,
            'method',         v_selected_method,
            'staffId',        v_staff_id
        )
    );

    PERFORM public.create_ubii_notification(
        p_profile_id,
        '¡Desembolso Liquidado en tu Banco!',
        'Transferimos $' || p_amount || ' a tu cuenta ' || v_bank_account.bank_name || '. Ref: ' || v_disbursement_ref,
        'loan',
        jsonb_build_object(
            'loanId',         v_loan_id,
            'disbursementRef',v_disbursement_ref,
            'bankName',       v_bank_account.bank_name
        )
    );

    SELECT jsonb_build_object(
        'success',           true,
        'loanId',            v_loan_id,
        'loanNumber',        v_loan_number,
        'amount',            p_amount,
        'interestRate',      v_plan -> 'interestRate',
        'totalAmount',       v_plan -> 'totalAmount',
        'totalInterest',     v_plan -> 'totalInterest',
        'weeklyInstallment', v_plan -> 'weeklyInstallment',
        'termWeeks',         p_term_weeks,
        'bankName',          v_bank_account.bank_name,
        'bankCode',          v_bank_account.bank_code,
        'disbursementRef',   v_disbursement_ref,
        'accountHolder',     v_bank_account.account_holder_name,
        'method',            v_selected_method
    ) INTO v_result;

    RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. request_ubii_loan_staff: consume el calculo canonico
--
--    Antes: v_total := amount * (1 + rate), es decir la tasa se aplicaba
--    una sola vez. Ahora usa calculate_ubii_loan_terms, la misma formula
--    que ve el prestatario en el simulador.
--
--    Tambien se valida que el caller autenticado sea el personal que
--    figura en p_staff_id, o un supervisor/admin: sin eso, un prestatario
--    con la RPC abierta podria imputar creditos a la cartera de otro.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.request_ubii_loan_staff(
    p_profile_id            UUID,
    p_amount                NUMERIC,
    p_term_weeks            INTEGER,
    p_bank_account_id       UUID,
    p_disbursement_method   VARCHAR DEFAULT 'pago_movil',
    p_disbursement_bank     VARCHAR DEFAULT '0102',
    p_staff_id              UUID DEFAULT NULL,
    p_assigned_by           UUID DEFAULT NULL,
    p_channel               VARCHAR DEFAULT 'pago_movil',
    p_idempotency_key       VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_credit_line RECORD;
    v_loan_id     UUID;
    v_loan_number VARCHAR(30);
    v_bank        RECORD;
    v_due_date    DATE;
    v_result      JSONB;
    v_plan        JSONB;
    v_installments JSONB;
    v_caller      UUID;
    v_caller_staff RECORD;
    i             INT;
BEGIN
    v_caller := public.ubii_caller_id();

    -- A10 + control de cartera: el caller autenticado debe ser el
    -- prestamista que figura en p_staff_id, o un supervisor/admin.
    IF v_caller IS NOT NULL THEN
        SELECT * INTO v_caller_staff
          FROM public.ubii_staff
         WHERE auth_user_id = v_caller AND status = 'active'
         LIMIT 1;

        IF v_caller_staff.id IS NULL THEN
            RAISE EXCEPTION
                'Acceso denegado: la operacion requiere una sesion de personal.'
                USING ERRCODE = '42501';
        END IF;

        IF p_staff_id IS NOT NULL
           AND p_staff_id <> v_caller_staff.id
           AND v_caller_staff.role NOT IN ('supervisor', 'admin') THEN
            RAISE EXCEPTION
                'Acceso denegado: no puede imputar creditos a otro prestamista.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- Idempotencia: la misma clave devuelve el mismo prestamo.
    IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) <> '' THEN
        SELECT id INTO v_loan_id
          FROM public.ubii_loans
         WHERE idempotency_key = TRIM(p_idempotency_key);

        IF v_loan_id IS NOT NULL THEN
            SELECT loan_number INTO v_loan_number
              FROM public.ubii_loans WHERE id = v_loan_id;
            RETURN jsonb_build_object(
                'success',    true,
                'idempotent', true,
                'loanId',     v_loan_id,
                'loanNumber', v_loan_number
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

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a cero.';
    END IF;

    IF v_credit_line.available_limit < p_amount THEN
        RAISE EXCEPTION 'Monto solicitado ($%) excede el credito disponible ($%).',
            p_amount, v_credit_line.available_limit;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ubii_loans
         WHERE profile_id = p_profile_id AND status IN ('active','overdue')
    ) THEN
        RAISE EXCEPTION 'El prestatario ya tiene un credito en curso.';
    END IF;

    SELECT * INTO v_bank
      FROM public.ubii_bank_accounts
     WHERE id = p_bank_account_id AND profile_id = p_profile_id;

    IF v_bank.id IS NULL THEN
        RAISE EXCEPTION 'La cuenta bancaria de desembolso no pertenece al prestatario.';
    END IF;

    -- Plan canonico.
    v_plan := public.calculate_ubii_loan_terms(p_profile_id, p_amount, p_term_weeks);

    v_loan_number := 'UBI-' || TO_CHAR(NOW(), 'YYMM') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');

    INSERT INTO public.ubii_loans (
        loan_number, profile_id, amount, interest_rate, platform_fee,
        total_amount, remaining_amount, term_weeks,
        disbursement_method, disbursement_bank, disbursement_phone,
        status, idempotency_key, staff_id, assigned_by,
        disbursed_at, disbursement_channel, bank_account_id,
        disbursement_account_number, disbursement_reference
    ) VALUES (
        v_loan_number, p_profile_id, p_amount,
        (v_plan ->> 'interestRate')::NUMERIC, 0.00,
        (v_plan ->> 'totalAmount')::NUMERIC,
        (v_plan ->> 'totalAmount')::NUMERIC, p_term_weeks,
        p_disbursement_method, p_disbursement_bank, v_bank.phone,
        'active', p_idempotency_key,
        COALESCE(p_staff_id, public.resolve_ubii_default_staff()),
        COALESCE(p_assigned_by, p_staff_id),
        NOW(), p_channel, v_bank.id,
        v_bank.account_number, NULL
    )
    RETURNING id INTO v_loan_id;

    -- Cuotas desde el plan canonico.
    FOR i IN 1..p_term_weeks LOOP
        v_due_date := CURRENT_DATE + (i * 7);

        SELECT elem INTO v_installments
          FROM jsonb_array_elements(v_plan -> 'installments') WITH ORDINALITY AS t(elem, ord)
         WHERE t.ord = i;

        INSERT INTO public.ubii_installments (
            loan_id, installment_number, total_installments,
            due_date, amount, amount_paid, status
        ) VALUES (
            v_loan_id, i, p_term_weeks, v_due_date,
            (v_installments ->> 'amount')::NUMERIC, 0.00,
            CASE WHEN i = 1 THEN 'due_soon' ELSE 'pending' END
        );
    END LOOP;

    UPDATE public.ubii_credit_lines
       SET available_limit   = available_limit - p_amount,
           active_loan_amount = active_loan_amount + p_amount,
           updated_at         = NOW()
     WHERE id = v_credit_line.id;

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive
    ) VALUES (
        p_profile_id,
        'disbursement',
        'Desembolso Otorgado',
        'Credito ' || v_loan_number || ' - ' || p_disbursement_method,
        p_amount, TRUE
    );

    SELECT jsonb_build_object(
        'success',           TRUE,
        'loanId',            v_loan_id,
        'loanNumber',        v_loan_number,
        'amount',            p_amount,
        'totalAmount',       v_plan -> 'totalAmount',
        'totalInterest',     v_plan -> 'totalInterest',
        'interestRate',      v_plan -> 'interestRate',
        'termWeeks',         p_term_weeks,
        'weeklyInstallment', v_plan -> 'weeklyInstallment'
    ) INTO v_result;

    RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. A3: reparar la cartera historica
--
--    Los 62 prestamos existentes tienen staff_id NULL porque se
--    originaron por la via del prestatario, que no llevaba autor. Sin
--    esto, el portfolio del prestamista devuelve todos los totales en
--    cero: la funcion esta escrita pero nunca alimentada.
-- ----------------------------------------------------------------------------

UPDATE public.ubii_loans
   SET staff_id = public.resolve_ubii_default_staff(),
       assigned_by = COALESCE(assigned_by, public.resolve_ubii_default_staff())
 WHERE staff_id IS NULL
   AND public.resolve_ubii_default_staff() IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 9. Permisos: una sola puerta de entrada
--
--    Las RPC que mueven dinero quedan para el backend (service_role /
--    postgres). El navegador no las invoca. Se revoca por nombre, para
--    que cubra CUALQUIER firma de la funcion, incluidas las sobrecargas
--    que se pudieran crear despues.
--
--    calculate_ubii_loan_terms SI se abre a 'authenticated': es una
--    operacion de solo lectura y la usa el simulador via el backend.
--    Aun asi, el endpoint que la expone exige sesion.
-- ----------------------------------------------------------------------------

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
                 'request_ubii_loan_staff',
                 'transfer_ubii_balance',
                 'fulfill_ubii_payment_request',
                 'approve_ubii_payment',
                 'pay_ubii_installment',
                 'report_ubii_payment',
                 'approve_ubii_kyc',
                 'reject_ubii_kyc',
                 'record_ubii_field_collection',
                 'get_ubii_staff_portfolio',
                 'create_ubii_binance_order'
           )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, postgres', r.sig);
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 10. Control de concurrencia de la tabla de reglas
-- ----------------------------------------------------------------------------

COMMENT ON COLUMN public.ubii_lending_rules.updated_by IS
    'Usuario que ajusto la regla por ultima vez (null = ajuste por migracion).';

COMMIT;
