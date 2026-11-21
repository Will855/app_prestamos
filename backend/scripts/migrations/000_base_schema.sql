-- ============================================================================
-- UBII LENDING - 000 SCHEMA BASE
-- ----------------------------------------------------------------------------
-- Este archivo es la BASE del esquema de Ubii: tablas, indices, claves
-- foraneas, RLS, policies, permisos y las funciones que existian antes de
-- las migraciones ordenadas.
--
-- De donde sale:
--   Extraido del dump pg_dump del Postgres de la VM (produccion), que
--   mezclaba el esquema de Ubii con el de la plataforma veterinaria
--   (79 tablas, 78 funciones). Aqui solo queda Ubii.
--
-- Por que existe:
--   El repositorio no tenia NINGUN archivo que creara las tablas base.
--   `ubii_profiles`, `ubii_loans`, `ubii_credit_lines`, `ubii_installments`
--   y `ubii_payments` solo existian dentro del dump de la VM: no habia
--   forma de levantar un entorno limpio desde cero, ni de reproducir el
--   despliegue en otra maquina.
--
--   Este archivo es el punto de partida de `migrate.sh`. A partir de aqui
--   se aplican 001..012, cada uno con su version registrada en
--   `public.ubii_schema_migrations`.
--
-- Que NO va aqui:
--   - Las tablas que crean las migraciones: `ubii_lending_rules` (011),
--     `ubii_binance_nonces` (007).
--   - Las funciones que las migraciones reemplazan: se dejan aqui en su
--     estado historico y las migraciones las sobrescriben con la version
--     corregida. Asi el historial queda auditable.
--   - `ubii_caller_id()`: es una utilidad compartida que se define aqui
--     porque la usan las migraciones 002, 003, 005, 006 y 011, y la primera
--     que la necesita (002) corre antes de donde se creaba (005).
--   - `validate_ubii_kyc_image()`: la crea la migracion 003, que corre
--     antes que la 005 que la usa. No se define aqui para que la version
--     que gana sea la de 003.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tablas
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ubii_audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action character varying(100) NOT NULL,
    category character varying(50) DEFAULT 'system'::character varying NOT NULL,
    performed_by uuid,
    target_profile_id uuid,
    entity_type character varying(50) NOT NULL,
    entity_id uuid,
    old_values jsonb,
    new_values jsonb,
    ip_address character varying(45),
    user_agent text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.ubii_audit_logs OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_bank_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    bank_code character varying(10) NOT NULL,
    bank_name character varying(100) NOT NULL,
    account_number character varying(30),
    account_type character varying(20) DEFAULT 'pago_movil'::character varying NOT NULL,
    phone character varying(25),
    cedula_type character varying(2) DEFAULT 'V'::character varying NOT NULL,
    cedula_number character varying(15) NOT NULL,
    account_holder_name character varying(120),
    is_default boolean DEFAULT false NOT NULL,
    is_verified boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ubii_bank_accounts_account_type_check CHECK (((account_type)::text = ANY ((ARRAY['pago_movil'::character varying, 'corriente'::character varying, 'ahorro'::character varying])::text[]))),
    CONSTRAINT ubii_bank_accounts_cedula_type_check CHECK (((cedula_type)::text = ANY ((ARRAY['V'::character varying, 'E'::character varying, 'J'::character varying, 'G'::character varying])::text[])))
);


ALTER TABLE public.ubii_bank_accounts OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_binance_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    merchant_trade_no character varying(64) NOT NULL,
    prepay_id character varying(128),
    order_type character varying(30) NOT NULL,
    loan_id uuid,
    installment_id uuid,
    currency character varying(10) DEFAULT 'USDT'::character varying NOT NULL,
    amount numeric(14,4) NOT NULL,
    fiat_amount_usd numeric(12,2) NOT NULL,
    status character varying(20) DEFAULT 'INITIAL'::character varying NOT NULL,
    qr_content text,
    qr_image_url text,
    checkout_url text,
    webhook_payload jsonb,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ubii_binance_orders_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT ubii_binance_orders_currency_check CHECK (((currency)::text = ANY ((ARRAY['USDT'::character varying, 'USDC'::character varying])::text[]))),
    CONSTRAINT ubii_binance_orders_fiat_amount_usd_check CHECK ((fiat_amount_usd > (0)::numeric)),
    CONSTRAINT ubii_binance_orders_order_type_check CHECK (((order_type)::text = ANY ((ARRAY['deposit'::character varying, 'loan_repayment'::character varying])::text[]))),
    CONSTRAINT ubii_binance_orders_status_check CHECK (((status)::text = ANY ((ARRAY['INITIAL'::character varying, 'PENDING'::character varying, 'PAID'::character varying, 'FAILED'::character varying, 'EXPIRED'::character varying])::text[])))
);


ALTER TABLE public.ubii_binance_orders OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_branches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(120) NOT NULL,
    region character varying(80),
    address text,
    phone character varying(25),
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.ubii_branches OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_credit_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    tier character varying(20) DEFAULT 'bronce'::character varying NOT NULL,
    total_limit numeric(12,2) DEFAULT 50.00 NOT NULL,
    available_limit numeric(12,2) DEFAULT 50.00 NOT NULL,
    active_loan_amount numeric(12,2) DEFAULT 0.00 NOT NULL,
    credit_score integer DEFAULT 350 NOT NULL,
    payment_streak integer DEFAULT 0 NOT NULL,
    completed_loans_count integer DEFAULT 0 NOT NULL,
    payments_to_next_tier integer DEFAULT 3 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT ubii_credit_lines_credit_score_check CHECK (((credit_score >= 0) AND (credit_score <= 1000))),
    CONSTRAINT ubii_credit_lines_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'frozen'::character varying, 'suspended'::character varying])::text[]))),
    CONSTRAINT ubii_credit_lines_tier_check CHECK (((tier)::text = ANY ((ARRAY['bronce'::character varying, 'plata'::character varying, 'oro'::character varying, 'platino'::character varying])::text[])))
);


ALTER TABLE public.ubii_credit_lines OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_installments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    loan_id uuid NOT NULL,
    installment_number integer NOT NULL,
    total_installments integer NOT NULL,
    due_date date NOT NULL,
    amount numeric(12,2) NOT NULL,
    amount_paid numeric(12,2) DEFAULT 0.00 NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT ubii_installments_status_check CHECK (((status)::text = ANY (ARRAY['pending'::text, 'due_soon'::text, 'pending_review'::text, 'paid'::text, 'overdue'::text])))
);


ALTER TABLE public.ubii_installments OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_kyc_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    cedula_type character varying(2) NOT NULL,
    cedula_number character varying(15) NOT NULL,
    full_name character varying(120) NOT NULL,
    document_photo_url text NOT NULL,
    selfie_photo_url text NOT NULL,
    status character varying(30) DEFAULT 'pending_review'::character varying NOT NULL,
    rejection_reason text,
    reviewer_notes text,
    submitted_at timestamp with time zone DEFAULT now(),
    reviewed_at timestamp with time zone,
    reviewer_id uuid,
    ip_address character varying(45),
    device_fingerprint character varying(128),
    cne_match boolean DEFAULT false,
    risk_score integer DEFAULT 0,
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT ubii_kyc_verifications_status_check CHECK (((status)::text = ANY ((ARRAY['pending_review'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.ubii_kyc_verifications OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_loans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    loan_number character varying(30) NOT NULL,
    profile_id uuid NOT NULL,
    amount numeric(12,2) NOT NULL,
    interest_rate numeric(5,2) DEFAULT 0.00 NOT NULL,
    platform_fee numeric(12,2) DEFAULT 0.00 NOT NULL,
    total_amount numeric(12,2) NOT NULL,
    remaining_amount numeric(12,2) NOT NULL,
    term_weeks integer DEFAULT 4 NOT NULL,
    disbursement_method character varying(30) DEFAULT 'pago_movil'::character varying,
    disbursement_bank character varying(10) DEFAULT '0102'::character varying,
    disbursement_phone character varying(20),
    status character varying(30) DEFAULT 'active'::character varying NOT NULL,
    idempotency_key character varying(64),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    frappe_loan_id character varying(100),
    bank_account_id uuid,
    disbursement_account_number character varying(30),
    disbursement_reference character varying(50),
    staff_id uuid,
    assigned_by uuid,
    disbursed_at timestamp with time zone,
    disbursement_channel character varying(30),
    field_collected_at timestamp with time zone,
    CONSTRAINT ubii_loans_status_check CHECK (((status)::text = ANY ((ARRAY['in_review'::character varying, 'active'::character varying, 'paid'::character varying, 'overdue'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.ubii_loans OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    title character varying(150) NOT NULL,
    body text NOT NULL,
    type character varying(30) NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_read boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    category character varying(30) DEFAULT 'general'::character varying,
    action_url character varying(255),
    CONSTRAINT ubii_notifications_type_check CHECK (((type)::text = ANY ((ARRAY['payment'::character varying, 'loan'::character varying, 'kyc'::character varying, 'transfer'::character varying, 'security'::character varying, 'promo'::character varying])::text[])))
);


ALTER TABLE public.ubii_notifications OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_otp_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identifier character varying(120) NOT NULL,
    otp_code character varying(6) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    attempts integer DEFAULT 0,
    verified boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.ubii_otp_verifications OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_payment_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_number character varying(35) NOT NULL,
    profile_id uuid NOT NULL,
    amount_usd numeric(12,2) NOT NULL,
    amount_ves numeric(14,2) NOT NULL,
    bcv_rate numeric(12,4) NOT NULL,
    concept text DEFAULT 'Cobro de fondos'::text NOT NULL,
    qr_code_data text NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    payer_id uuid,
    paid_at timestamp with time zone,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ubii_payment_requests_amount_usd_check CHECK ((amount_usd > (0)::numeric)),
    CONSTRAINT ubii_payment_requests_amount_ves_check CHECK ((amount_ves >= (0)::numeric)),
    CONSTRAINT ubii_payment_requests_bcv_rate_check CHECK ((bcv_rate > (0)::numeric)),
    CONSTRAINT ubii_payment_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'expired'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.ubii_payment_requests OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    loan_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    amount numeric(12,2) NOT NULL,
    payment_method character varying(30) DEFAULT 'pago_movil'::character varying NOT NULL,
    bank_origin character varying(30),
    reference_number character varying(60) NOT NULL,
    payment_date date DEFAULT CURRENT_DATE NOT NULL,
    status character varying(20) DEFAULT 'approved'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    binance_order_id uuid,
    installment_id uuid,
    collected_by uuid,
    collection_method character varying(30),
    field_notes text,
    CONSTRAINT ubii_payments_status_check CHECK (((status)::text = ANY (ARRAY['pending_review'::text, 'pending_verification'::text, 'approved'::text, 'rejected'::text])))
);


ALTER TABLE public.ubii_payments OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    auth_user_id uuid,
    cedula_type character varying(2) DEFAULT 'V'::character varying NOT NULL,
    cedula_number character varying(15) NOT NULL,
    first_name character varying(60) NOT NULL,
    last_name character varying(60) NOT NULL,
    full_name character varying(120) GENERATED ALWAYS AS ((((first_name)::text || ' '::text) || (last_name)::text)) STORED,
    phone character varying(25) NOT NULL,
    email character varying(120) NOT NULL,
    occupation character varying(80) DEFAULT 'Independiente'::character varying,
    monthly_income numeric(12,2) DEFAULT 250.00,
    birth_date date,
    avatar_url text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    kyc_status character varying(30) DEFAULT 'pending_review'::character varying,
    document_photo_url text,
    selfie_photo_url text,
    device_fingerprint character varying(128),
    ip_address inet,
    terms_accepted_at timestamp with time zone,
    CONSTRAINT ubii_profiles_kyc_status_check CHECK (((kyc_status)::text = ANY ((ARRAY['pending_review'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.ubii_profiles OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_staff (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    auth_user_id uuid,
    email character varying(120) NOT NULL,
    full_name character varying(120) NOT NULL,
    cedula_type character varying(2) DEFAULT 'V'::character varying NOT NULL,
    cedula_number character varying(15) NOT NULL,
    phone character varying(25),
    role character varying(30) DEFAULT 'analyst'::character varying NOT NULL,
    branch_id uuid,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    commission_rate numeric(5,4) DEFAULT 0.0000 NOT NULL,
    daily_cash_limit numeric(12,2) DEFAULT 0.00 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ubii_staff_commission_check CHECK (((commission_rate >= (0)::numeric) AND (commission_rate <= (1)::numeric))),
    CONSTRAINT ubii_staff_role_check CHECK (((role)::text = ANY (ARRAY['analyst'::text, 'supervisor'::text, 'collector'::text, 'admin'::text]))),
    CONSTRAINT ubii_staff_status_check CHECK (((status)::text = ANY (ARRAY['active'::text, 'suspended'::text, 'inactive'::text])))
);


ALTER TABLE public.ubii_staff OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_staff_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    branch_id uuid,
    action character varying(60) NOT NULL,
    entity_type character varying(50),
    entity_id uuid,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    ip_address character varying(45),
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.ubii_staff_sessions OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_system_settings (
    key character varying(50) NOT NULL,
    value jsonb NOT NULL,
    description text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid
);


ALTER TABLE public.ubii_system_settings OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    type character varying(30) NOT NULL,
    title character varying(100) NOT NULL,
    description text,
    amount numeric(12,2) NOT NULL,
    positive boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT ubii_transactions_type_check CHECK (((type)::text = ANY (ARRAY['disbursement'::text, 'repayment'::text, 'level_up'::text, 'bonus'::text, 'transfer_sent'::text, 'transfer_received'::text, 'payment_request_paid'::text, 'payment_request_received'::text, 'binance_deposit'::text, 'binance_repayment'::text, 'fee'::text])))
);


ALTER TABLE public.ubii_transactions OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.ubii_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transfer_number character varying(35) NOT NULL,
    sender_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    amount_usd numeric(12,2) NOT NULL,
    amount_ves numeric(14,2) NOT NULL,
    bcv_rate numeric(12,4) NOT NULL,
    fee_usd numeric(12,2) DEFAULT 0.00 NOT NULL,
    note text,
    status character varying(20) DEFAULT 'completed'::character varying NOT NULL,
    idempotency_key character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ubii_transfers_amount_usd_check CHECK ((amount_usd > (0)::numeric)),
    CONSTRAINT ubii_transfers_amount_ves_check CHECK ((amount_ves >= (0)::numeric)),
    CONSTRAINT ubii_transfers_bcv_rate_check CHECK ((bcv_rate > (0)::numeric)),
    CONSTRAINT ubii_transfers_fee_usd_check CHECK ((fee_usd >= (0)::numeric)),
    CONSTRAINT ubii_transfers_status_check CHECK (((status)::text = ANY ((ARRAY['completed'::character varying, 'pending'::character varying, 'cancelled'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.ubii_transfers OWNER TO postgres;


-- ----------------------------------------------------------------------------
-- 2. Claves primarias, unicas, de verificacion y foraneas
--
-- Cada restriccion se elimina antes de agregarse: sin esto, re-ejecutar el
-- base fallaria con "la restriccion ya existe".
-- ----------------------------------------------------------------------------

ALTER TABLE ONLY public.ubii_audit_logs
    DROP CONSTRAINT IF EXISTS ubii_audit_logs_pkey;

ALTER TABLE ONLY public.ubii_audit_logs
    ADD CONSTRAINT ubii_audit_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_bank_accounts
    DROP CONSTRAINT IF EXISTS ubii_bank_accounts_pkey;

ALTER TABLE ONLY public.ubii_bank_accounts
    ADD CONSTRAINT ubii_bank_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_binance_orders
    DROP CONSTRAINT IF EXISTS ubii_binance_orders_merchant_trade_no_key;

ALTER TABLE ONLY public.ubii_binance_orders
    ADD CONSTRAINT ubii_binance_orders_merchant_trade_no_key UNIQUE (merchant_trade_no);

ALTER TABLE ONLY public.ubii_binance_orders
    DROP CONSTRAINT IF EXISTS ubii_binance_orders_pkey;

ALTER TABLE ONLY public.ubii_binance_orders
    ADD CONSTRAINT ubii_binance_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_branches
    DROP CONSTRAINT IF EXISTS ubii_branches_code_key;

ALTER TABLE ONLY public.ubii_branches
    ADD CONSTRAINT ubii_branches_code_key UNIQUE (code);

ALTER TABLE ONLY public.ubii_branches
    DROP CONSTRAINT IF EXISTS ubii_branches_pkey;

ALTER TABLE ONLY public.ubii_branches
    ADD CONSTRAINT ubii_branches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_credit_lines
    DROP CONSTRAINT IF EXISTS ubii_credit_lines_pkey;

ALTER TABLE ONLY public.ubii_credit_lines
    ADD CONSTRAINT ubii_credit_lines_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_credit_lines
    DROP CONSTRAINT IF EXISTS ubii_credit_lines_profile_id_key;

ALTER TABLE ONLY public.ubii_credit_lines
    ADD CONSTRAINT ubii_credit_lines_profile_id_key UNIQUE (profile_id);

ALTER TABLE ONLY public.ubii_installments
    DROP CONSTRAINT IF EXISTS ubii_installments_pkey;

ALTER TABLE ONLY public.ubii_installments
    ADD CONSTRAINT ubii_installments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_kyc_verifications
    DROP CONSTRAINT IF EXISTS ubii_kyc_verifications_pkey;

ALTER TABLE ONLY public.ubii_kyc_verifications
    ADD CONSTRAINT ubii_kyc_verifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_kyc_verifications
    DROP CONSTRAINT IF EXISTS ubii_kyc_verifications_profile_id_key;

ALTER TABLE ONLY public.ubii_kyc_verifications
    ADD CONSTRAINT ubii_kyc_verifications_profile_id_key UNIQUE (profile_id);

ALTER TABLE ONLY public.ubii_loans
    DROP CONSTRAINT IF EXISTS ubii_loans_idempotency_key_key;

ALTER TABLE ONLY public.ubii_loans
    ADD CONSTRAINT ubii_loans_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY public.ubii_loans
    DROP CONSTRAINT IF EXISTS ubii_loans_loan_number_key;

ALTER TABLE ONLY public.ubii_loans
    ADD CONSTRAINT ubii_loans_loan_number_key UNIQUE (loan_number);

ALTER TABLE ONLY public.ubii_loans
    DROP CONSTRAINT IF EXISTS ubii_loans_pkey;

ALTER TABLE ONLY public.ubii_loans
    ADD CONSTRAINT ubii_loans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_notifications
    DROP CONSTRAINT IF EXISTS ubii_notifications_pkey;

ALTER TABLE ONLY public.ubii_notifications
    ADD CONSTRAINT ubii_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_otp_verifications
    DROP CONSTRAINT IF EXISTS ubii_otp_verifications_pkey;

ALTER TABLE ONLY public.ubii_otp_verifications
    ADD CONSTRAINT ubii_otp_verifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_payment_requests
    DROP CONSTRAINT IF EXISTS ubii_payment_requests_pkey;

ALTER TABLE ONLY public.ubii_payment_requests
    ADD CONSTRAINT ubii_payment_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_payment_requests
    DROP CONSTRAINT IF EXISTS ubii_payment_requests_request_number_key;

ALTER TABLE ONLY public.ubii_payment_requests
    ADD CONSTRAINT ubii_payment_requests_request_number_key UNIQUE (request_number);

ALTER TABLE ONLY public.ubii_payments
    DROP CONSTRAINT IF EXISTS ubii_payments_pkey;

ALTER TABLE ONLY public.ubii_payments
    ADD CONSTRAINT ubii_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_profiles
    DROP CONSTRAINT IF EXISTS ubii_profiles_cedula_number_key;

ALTER TABLE ONLY public.ubii_profiles
    ADD CONSTRAINT ubii_profiles_cedula_number_key UNIQUE (cedula_number);

ALTER TABLE ONLY public.ubii_profiles
    DROP CONSTRAINT IF EXISTS ubii_profiles_email_key;

ALTER TABLE ONLY public.ubii_profiles
    ADD CONSTRAINT ubii_profiles_email_key UNIQUE (email);

ALTER TABLE ONLY public.ubii_profiles
    DROP CONSTRAINT IF EXISTS ubii_profiles_phone_key;

ALTER TABLE ONLY public.ubii_profiles
    ADD CONSTRAINT ubii_profiles_phone_key UNIQUE (phone);

ALTER TABLE ONLY public.ubii_profiles
    DROP CONSTRAINT IF EXISTS ubii_profiles_pkey;

ALTER TABLE ONLY public.ubii_profiles
    ADD CONSTRAINT ubii_profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_staff
    DROP CONSTRAINT IF EXISTS ubii_staff_auth_user_id_key;

ALTER TABLE ONLY public.ubii_staff
    ADD CONSTRAINT ubii_staff_auth_user_id_key UNIQUE (auth_user_id);

ALTER TABLE ONLY public.ubii_staff
    DROP CONSTRAINT IF EXISTS ubii_staff_cedula_number_key;

ALTER TABLE ONLY public.ubii_staff
    ADD CONSTRAINT ubii_staff_cedula_number_key UNIQUE (cedula_number);

ALTER TABLE ONLY public.ubii_staff
    DROP CONSTRAINT IF EXISTS ubii_staff_email_key;

ALTER TABLE ONLY public.ubii_staff
    ADD CONSTRAINT ubii_staff_email_key UNIQUE (email);

ALTER TABLE ONLY public.ubii_staff
    DROP CONSTRAINT IF EXISTS ubii_staff_pkey;

ALTER TABLE ONLY public.ubii_staff
    ADD CONSTRAINT ubii_staff_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_staff_sessions
    DROP CONSTRAINT IF EXISTS ubii_staff_sessions_pkey;

ALTER TABLE ONLY public.ubii_staff_sessions
    ADD CONSTRAINT ubii_staff_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_system_settings
    DROP CONSTRAINT IF EXISTS ubii_system_settings_pkey;

ALTER TABLE ONLY public.ubii_system_settings
    ADD CONSTRAINT ubii_system_settings_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.ubii_transactions
    DROP CONSTRAINT IF EXISTS ubii_transactions_pkey;

ALTER TABLE ONLY public.ubii_transactions
    ADD CONSTRAINT ubii_transactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_transfers
    DROP CONSTRAINT IF EXISTS ubii_transfers_idempotency_key_key;

ALTER TABLE ONLY public.ubii_transfers
    ADD CONSTRAINT ubii_transfers_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY public.ubii_transfers
    DROP CONSTRAINT IF EXISTS ubii_transfers_pkey;

ALTER TABLE ONLY public.ubii_transfers
    ADD CONSTRAINT ubii_transfers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ubii_transfers
    DROP CONSTRAINT IF EXISTS ubii_transfers_transfer_number_key;

ALTER TABLE ONLY public.ubii_transfers
    ADD CONSTRAINT ubii_transfers_transfer_number_key UNIQUE (transfer_number);

ALTER TABLE ONLY public.ubii_audit_logs
    DROP CONSTRAINT IF EXISTS ubii_audit_logs_target_profile_id_fkey;

ALTER TABLE ONLY public.ubii_audit_logs
    ADD CONSTRAINT ubii_audit_logs_target_profile_id_fkey FOREIGN KEY (target_profile_id) REFERENCES public.ubii_profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_bank_accounts
    DROP CONSTRAINT IF EXISTS ubii_bank_accounts_profile_id_fkey;

ALTER TABLE ONLY public.ubii_bank_accounts
    ADD CONSTRAINT ubii_bank_accounts_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_binance_orders
    DROP CONSTRAINT IF EXISTS ubii_binance_orders_installment_id_fkey;

ALTER TABLE ONLY public.ubii_binance_orders
    ADD CONSTRAINT ubii_binance_orders_installment_id_fkey FOREIGN KEY (installment_id) REFERENCES public.ubii_installments(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_binance_orders
    DROP CONSTRAINT IF EXISTS ubii_binance_orders_loan_id_fkey;

ALTER TABLE ONLY public.ubii_binance_orders
    ADD CONSTRAINT ubii_binance_orders_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES public.ubii_loans(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_binance_orders
    DROP CONSTRAINT IF EXISTS ubii_binance_orders_profile_id_fkey;

ALTER TABLE ONLY public.ubii_binance_orders
    ADD CONSTRAINT ubii_binance_orders_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_credit_lines
    DROP CONSTRAINT IF EXISTS ubii_credit_lines_profile_id_fkey;

ALTER TABLE ONLY public.ubii_credit_lines
    ADD CONSTRAINT ubii_credit_lines_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_installments
    DROP CONSTRAINT IF EXISTS ubii_installments_loan_id_fkey;

ALTER TABLE ONLY public.ubii_installments
    ADD CONSTRAINT ubii_installments_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES public.ubii_loans(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_kyc_verifications
    DROP CONSTRAINT IF EXISTS ubii_kyc_verifications_profile_id_fkey;

ALTER TABLE ONLY public.ubii_kyc_verifications
    ADD CONSTRAINT ubii_kyc_verifications_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_loans
    DROP CONSTRAINT IF EXISTS ubii_loans_assigned_by_fkey;

ALTER TABLE ONLY public.ubii_loans
    ADD CONSTRAINT ubii_loans_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.ubii_staff(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_loans
    DROP CONSTRAINT IF EXISTS ubii_loans_bank_account_id_fkey;

ALTER TABLE ONLY public.ubii_loans
    ADD CONSTRAINT ubii_loans_bank_account_id_fkey FOREIGN KEY (bank_account_id) REFERENCES public.ubii_bank_accounts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_loans
    DROP CONSTRAINT IF EXISTS ubii_loans_profile_id_fkey;

ALTER TABLE ONLY public.ubii_loans
    ADD CONSTRAINT ubii_loans_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_loans
    DROP CONSTRAINT IF EXISTS ubii_loans_staff_id_fkey;

ALTER TABLE ONLY public.ubii_loans
    ADD CONSTRAINT ubii_loans_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.ubii_staff(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_notifications
    DROP CONSTRAINT IF EXISTS ubii_notifications_profile_id_fkey;

ALTER TABLE ONLY public.ubii_notifications
    ADD CONSTRAINT ubii_notifications_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_payment_requests
    DROP CONSTRAINT IF EXISTS ubii_payment_requests_payer_id_fkey;

ALTER TABLE ONLY public.ubii_payment_requests
    ADD CONSTRAINT ubii_payment_requests_payer_id_fkey FOREIGN KEY (payer_id) REFERENCES public.ubii_profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_payment_requests
    DROP CONSTRAINT IF EXISTS ubii_payment_requests_profile_id_fkey;

ALTER TABLE ONLY public.ubii_payment_requests
    ADD CONSTRAINT ubii_payment_requests_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_payments
    DROP CONSTRAINT IF EXISTS ubii_payments_binance_order_id_fkey;

ALTER TABLE ONLY public.ubii_payments
    ADD CONSTRAINT ubii_payments_binance_order_id_fkey FOREIGN KEY (binance_order_id) REFERENCES public.ubii_binance_orders(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_payments
    DROP CONSTRAINT IF EXISTS ubii_payments_collected_by_fkey;

ALTER TABLE ONLY public.ubii_payments
    ADD CONSTRAINT ubii_payments_collected_by_fkey FOREIGN KEY (collected_by) REFERENCES public.ubii_staff(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_payments
    DROP CONSTRAINT IF EXISTS ubii_payments_installment_id_fkey;

ALTER TABLE ONLY public.ubii_payments
    ADD CONSTRAINT ubii_payments_installment_id_fkey FOREIGN KEY (installment_id) REFERENCES public.ubii_installments(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_payments
    DROP CONSTRAINT IF EXISTS ubii_payments_loan_id_fkey;

ALTER TABLE ONLY public.ubii_payments
    ADD CONSTRAINT ubii_payments_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES public.ubii_loans(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_payments
    DROP CONSTRAINT IF EXISTS ubii_payments_profile_id_fkey;

ALTER TABLE ONLY public.ubii_payments
    ADD CONSTRAINT ubii_payments_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_staff
    DROP CONSTRAINT IF EXISTS ubii_staff_branch_id_fkey;

ALTER TABLE ONLY public.ubii_staff
    ADD CONSTRAINT ubii_staff_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.ubii_branches(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_staff_sessions
    DROP CONSTRAINT IF EXISTS ubii_staff_sessions_branch_id_fkey;

ALTER TABLE ONLY public.ubii_staff_sessions
    ADD CONSTRAINT ubii_staff_sessions_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.ubii_branches(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ubii_staff_sessions
    DROP CONSTRAINT IF EXISTS ubii_staff_sessions_staff_id_fkey;

ALTER TABLE ONLY public.ubii_staff_sessions
    ADD CONSTRAINT ubii_staff_sessions_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.ubii_staff(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_transactions
    DROP CONSTRAINT IF EXISTS ubii_transactions_profile_id_fkey;

ALTER TABLE ONLY public.ubii_transactions
    ADD CONSTRAINT ubii_transactions_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.ubii_profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ubii_transfers
    DROP CONSTRAINT IF EXISTS ubii_transfers_recipient_id_fkey;

ALTER TABLE ONLY public.ubii_transfers
    ADD CONSTRAINT ubii_transfers_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.ubii_profiles(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.ubii_transfers
    DROP CONSTRAINT IF EXISTS ubii_transfers_sender_id_fkey;

ALTER TABLE ONLY public.ubii_transfers
    ADD CONSTRAINT ubii_transfers_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.ubii_profiles(id) ON DELETE RESTRICT;


-- Las dos claves foraneas hacia `auth.users` (GoTrue) se agregan al final,
-- en la seccion 8, porque `auth.users` solo existe despues de que GoTrue
-- arranca. Van dentro de un bloque que verifica su existencia.
-- ----------------------------------------------------------------------------


-- ----------------------------------------------------------------------------
-- 3. Vistas
-- ----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_ubii_staff_directory AS
 SELECT s.id,
    s.full_name,
    s.role,
    s.branch_id,
    b.name AS branch_name,
    b.code AS branch_code,
    s.status,
    s.created_at
   FROM (public.ubii_staff s
     LEFT JOIN public.ubii_branches b ON ((b.id = s.branch_id)));


ALTER VIEW public.v_ubii_staff_directory OWNER TO postgres;


-- ----------------------------------------------------------------------------
-- 4. Indices
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_ubii_audit_logs_action ON public.ubii_audit_logs USING btree (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ubii_audit_logs_entity ON public.ubii_audit_logs USING btree (entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_ubii_audit_logs_target ON public.ubii_audit_logs USING btree (target_profile_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ubii_bank_accounts_profile ON public.ubii_bank_accounts USING btree (profile_id);

CREATE INDEX IF NOT EXISTS idx_ubii_binance_orders_profile ON public.ubii_binance_orders USING btree (profile_id, status);

CREATE INDEX IF NOT EXISTS idx_ubii_binance_orders_status ON public.ubii_binance_orders USING btree (status);

CREATE INDEX IF NOT EXISTS idx_ubii_binance_orders_trade_no ON public.ubii_binance_orders USING btree (merchant_trade_no);

CREATE INDEX IF NOT EXISTS idx_ubii_loans_bank_account ON public.ubii_loans USING btree (bank_account_id);

CREATE INDEX IF NOT EXISTS idx_ubii_loans_frappe_loan_id ON public.ubii_loans USING btree (frappe_loan_id);

CREATE INDEX IF NOT EXISTS idx_ubii_loans_staff_id ON public.ubii_loans USING btree (staff_id);

CREATE INDEX IF NOT EXISTS idx_ubii_notifications_profile ON public.ubii_notifications USING btree (profile_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ubii_otp_identifier ON public.ubii_otp_verifications USING btree (identifier, verified, expires_at);

CREATE INDEX IF NOT EXISTS idx_ubii_payment_requests_number ON public.ubii_payment_requests USING btree (request_number);

CREATE INDEX IF NOT EXISTS idx_ubii_payment_requests_profile ON public.ubii_payment_requests USING btree (profile_id, status);

CREATE INDEX IF NOT EXISTS idx_ubii_payment_requests_status ON public.ubii_payment_requests USING btree (status);

CREATE INDEX IF NOT EXISTS idx_ubii_payments_installment_id ON public.ubii_payments USING btree (installment_id);

CREATE INDEX IF NOT EXISTS idx_ubii_staff_branch ON public.ubii_staff USING btree (branch_id);

CREATE INDEX IF NOT EXISTS idx_ubii_staff_role ON public.ubii_staff USING btree (role);

CREATE INDEX IF NOT EXISTS idx_ubii_staff_sessions_action ON public.ubii_staff_sessions USING btree (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ubii_staff_sessions_staff ON public.ubii_staff_sessions USING btree (staff_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ubii_staff_status ON public.ubii_staff USING btree (status);

CREATE INDEX IF NOT EXISTS idx_ubii_transfers_idempotency ON public.ubii_transfers USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_ubii_transfers_number ON public.ubii_transfers USING btree (transfer_number);

CREATE INDEX IF NOT EXISTS idx_ubii_transfers_recipient ON public.ubii_transfers USING btree (recipient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ubii_transfers_sender ON public.ubii_transfers USING btree (sender_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_payment_ref ON public.ubii_payments USING btree (bank_origin, reference_number);


-- ----------------------------------------------------------------------------
-- 4. Row Level Security y policies
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_audit_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_bank_accounts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_binance_orders ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_branches ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_credit_lines ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_installments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_kyc_verifications ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_loans ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_notifications ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_otp_verifications ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_payment_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_payments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_staff ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_staff_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_system_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_transactions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ubii_transfers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow admin manage system settings" ON public.ubii_system_settings USING (((auth.role() = 'service_role'::text) OR (auth.role() = 'postgres'::text)));

CREATE POLICY "Allow read system settings" ON public.ubii_system_settings FOR SELECT USING (true);

CREATE POLICY "Authenticated can view branches" ON public.ubii_branches FOR SELECT TO authenticated USING (((auth.role() = 'service_role'::text) OR (auth.uid() IS NOT NULL)));

CREATE POLICY "Borrower can manage own bank accounts" ON public.ubii_bank_accounts TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can update read status of own notifications" ON public.ubii_notifications FOR UPDATE TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own audit trail" ON public.ubii_audit_logs FOR SELECT TO authenticated USING ((target_profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own binance orders" ON public.ubii_binance_orders FOR SELECT TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own credit line" ON public.ubii_credit_lines FOR SELECT TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own installments" ON public.ubii_installments FOR SELECT TO authenticated USING ((loan_id IN ( SELECT l.id
   FROM (public.ubii_loans l
     JOIN public.ubii_profiles p ON ((p.id = l.profile_id)))
  WHERE (p.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own kyc" ON public.ubii_kyc_verifications FOR SELECT TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own loans" ON public.ubii_loans FOR SELECT TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own notifications" ON public.ubii_notifications FOR SELECT TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own payments" ON public.ubii_payments FOR SELECT TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Borrower can view own profile" ON public.ubii_profiles FOR SELECT TO authenticated USING ((auth_user_id = auth.uid()));

CREATE POLICY "Borrower can view own transactions" ON public.ubii_transactions FOR SELECT TO authenticated USING ((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))));

CREATE POLICY "Public can verify otp" ON public.ubii_otp_verifications USING (true) WITH CHECK (true);

CREATE POLICY "Service role manages staff sessions" ON public.ubii_staff_sessions TO service_role USING (true) WITH CHECK (true);

CREATE POLICY "Staff can view own record" ON public.ubii_staff FOR SELECT TO authenticated USING (((auth_user_id = auth.uid()) OR (auth.role() = 'service_role'::text)));

CREATE POLICY "Users can create own payment requests" ON public.ubii_payment_requests FOR INSERT WITH CHECK (((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))) OR (auth.uid() IS NULL)));

CREATE POLICY "Users can read own profile" ON public.ubii_profiles FOR SELECT USING (((auth.uid() = auth_user_id) OR (auth.uid() IS NULL)));

CREATE POLICY "Users can update own profile" ON public.ubii_profiles FOR UPDATE USING (((auth.uid() = auth_user_id) OR (auth.uid() IS NULL)));

CREATE POLICY "Users can view payment requests" ON public.ubii_payment_requests FOR SELECT USING (((profile_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))) OR ((status)::text = 'pending'::text) OR (auth.uid() IS NULL)));

CREATE POLICY "Users can view transfers where sender or recipient" ON public.ubii_transfers FOR SELECT USING (((sender_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))) OR (recipient_id IN ( SELECT ubii_profiles.id
   FROM public.ubii_profiles
  WHERE (ubii_profiles.auth_user_id = auth.uid()))) OR (auth.uid() IS NULL)));


-- ----------------------------------------------------------------------------
-- 5. Funciones
--
-- Las funciones que las migraciones 001..012 reemplazan se dejan aqui en su
-- estado historico (el que tenia la VM). Las migraciones las sobrescriben.
-- Las dos utilidades del final (ubii_caller_id, validate_ubii_kyc_image) no
-- existian en la VM: se anaden aqui porque las usan varias migraciones y
-- asi estas no dependen entre si en el orden.
-- ----------------------------------------------------------------------------

CREATE FUNCTION public.add_ubii_bank_account(p_profile_id uuid, p_bank_code character varying, p_bank_name character varying, p_account_number character varying, p_account_type character varying DEFAULT 'pago_movil'::character varying, p_phone character varying DEFAULT NULL::character varying, p_cedula_type character varying DEFAULT 'V'::character varying, p_cedula_number character varying DEFAULT ''::character varying, p_is_default boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_profile RECORD;
    v_acc_id UUID;
    v_holder_name VARCHAR;
BEGIN
    SELECT * INTO v_profile FROM public.ubii_profiles WHERE id = p_profile_id;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    v_holder_name := v_profile.full_name;

    IF p_is_default THEN
        UPDATE public.ubii_bank_accounts
        SET is_default = false
        WHERE profile_id = p_profile_id;
    END IF;

    INSERT INTO public.ubii_bank_accounts (
        profile_id,
        bank_code,
        bank_name,
        account_number,
        account_type,
        phone,
        cedula_type,
        cedula_number,
        account_holder_name,
        is_default,
        is_verified,
        created_at,
        updated_at
    ) VALUES (
        p_profile_id,
        p_bank_code,
        p_bank_name,
        p_account_number,
        COALESCE(p_account_type, 'pago_movil'),
        COALESCE(p_phone, v_profile.phone),
        COALESCE(p_cedula_type, v_profile.cedula_type),
        COALESCE(NULLIF(p_cedula_number, ''), v_profile.cedula_number),
        v_holder_name,
        COALESCE(p_is_default, false),
        true,
        NOW(),
        NOW()
    ) RETURNING id INTO v_acc_id;

    RETURN jsonb_build_object(
        'success', true,
        'bankAccountId', v_acc_id,
        'message', 'Cuenta bancaria o Pago Móvil agregado exitosamente.'
    );
END;
$$;


ALTER FUNCTION public.add_ubii_bank_account(p_profile_id uuid, p_bank_code character varying, p_bank_name character varying, p_account_number character varying, p_account_type character varying, p_phone character varying, p_cedula_type character varying, p_cedula_number character varying, p_is_default boolean) OWNER TO postgres;

CREATE FUNCTION public.approve_ubii_kyc(p_profile_id uuid, p_notes text DEFAULT 'Aprobado manualmente por analista de cumplimiento'::text, p_reviewer_id uuid DEFAULT NULL::uuid, p_risk_score integer DEFAULT 10) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $_$
DECLARE
    v_profile RECORD;
    v_old_kyc_status VARCHAR;
BEGIN
    SELECT * INTO v_profile FROM public.ubii_profiles WHERE id = p_profile_id FOR UPDATE;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    v_old_kyc_status := v_profile.kyc_status;

    -- 1. Actualizar estado de perfil
    UPDATE public.ubii_profiles
    SET kyc_status = 'approved',
        updated_at = NOW()
    WHERE id = p_profile_id;

    -- 2. Activar línea de crédito
    UPDATE public.ubii_credit_lines
    SET status = 'active',
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    -- 3. Actualizar cola de verificación
    UPDATE public.ubii_kyc_verifications
    SET status = 'approved',
        reviewer_id = p_reviewer_id,
        reviewer_notes = p_notes,
        risk_score = COALESCE(p_risk_score, 10),
        reviewed_at = NOW(),
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    -- 4. Registrar transacción de gamificación
    INSERT INTO public.ubii_transactions (
        profile_id,
        type,
        title,
        description,
        amount,
        positive,
        created_at
    ) VALUES (
        p_profile_id,
        'level_up',
        '¡Identidad Aprobada por Cumplimiento!',
        'Documentos verificados exitosamente. Tu línea de crédito Semilla de $50 USD ya está disponible para usar.',
        50.00,
        true,
        NOW()
    );

    -- 5. Enviar Notificación In-App al usuario
    PERFORM public.create_ubii_notification(
        p_profile_id,
        '¡Identidad Aprobada con Éxito!',
        'Tu cuenta ha sido aprobada por nuestro equipo de cumplimiento. Tu línea de crédito Semilla ($50 USD) ya está activa.',
        'kyc',
        jsonb_build_object('status', 'approved', 'notes', p_notes)
    );

    -- 6. Registrar en Auditoría
    PERFORM public.log_ubii_audit(
        'APPROVE_KYC',
        'compliance',
        p_reviewer_id,
        p_profile_id,
        'ubii_kyc_verifications',
        NULL,
        jsonb_build_object('kyc_status', v_old_kyc_status),
        jsonb_build_object('kyc_status', 'approved', 'notes', p_notes, 'risk_score', p_risk_score)
    );

    RETURN jsonb_build_object(
        'success', true,
        'status', 'approved',
        'message', 'Perfil y línea de crédito aprobados exitosamente.'
    );
END;
$_$;


ALTER FUNCTION public.approve_ubii_kyc(p_profile_id uuid, p_notes text, p_reviewer_id uuid, p_risk_score integer) OWNER TO postgres;

CREATE FUNCTION public.approve_ubii_payment(p_payment_id uuid, p_reviewer_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $_$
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
$_$;


ALTER FUNCTION public.approve_ubii_payment(p_payment_id uuid, p_reviewer_id uuid) OWNER TO postgres;

CREATE FUNCTION public.create_ubii_binance_order(p_profile_id uuid, p_order_type character varying, p_amount numeric, p_currency character varying DEFAULT 'USDT'::character varying, p_loan_id uuid DEFAULT NULL::uuid, p_installment_id uuid DEFAULT NULL::uuid, p_merchant_trade_no character varying DEFAULT NULL::character varying, p_prepay_id character varying DEFAULT NULL::character varying, p_qr_content text DEFAULT NULL::text, p_qr_image_url text DEFAULT NULL::text, p_checkout_url text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_trade_no VARCHAR(64);
    v_order_id UUID;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'El monto debe ser mayor a 0.';
    END IF;

    IF p_order_type NOT IN ('deposit', 'loan_repayment') THEN
        RAISE EXCEPTION 'Tipo de orden inválido: %. Debe ser deposit o loan_repayment.', p_order_type;
    END IF;

    v_trade_no := COALESCE(
        NULLIF(TRIM(p_merchant_trade_no), ''),
        'BIN-' || to_char(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(random() * 100000000)::TEXT, 8, '0')
    );

    INSERT INTO public.ubii_binance_orders (
        profile_id,
        merchant_trade_no,
        prepay_id,
        order_type,
        loan_id,
        installment_id,
        currency,
        amount,
        fiat_amount_usd,
        status,
        qr_content,
        qr_image_url,
        checkout_url,
        created_at,
        updated_at
    ) VALUES (
        p_profile_id,
        v_trade_no,
        p_prepay_id,
        p_order_type,
        p_loan_id,
        p_installment_id,
        COALESCE(p_currency, 'USDT'),
        p_amount,
        ROUND(p_amount, 2), -- 1 USDT / USDC = 1 USD
        'INITIAL',
        p_qr_content,
        p_qr_image_url,
        p_checkout_url,
        NOW(),
        NOW()
    ) RETURNING id INTO v_order_id;

    RETURN jsonb_build_object(
        'success', true,
        'orderId', v_order_id,
        'merchantTradeNo', v_trade_no,
        'amount', p_amount,
        'currency', p_currency,
        'orderType', p_order_type,
        'status', 'INITIAL',
        'createdAt', NOW()
    );
END;
$$;


ALTER FUNCTION public.create_ubii_binance_order(p_profile_id uuid, p_order_type character varying, p_amount numeric, p_currency character varying, p_loan_id uuid, p_installment_id uuid, p_merchant_trade_no character varying, p_prepay_id character varying, p_qr_content text, p_qr_image_url text, p_checkout_url text) OWNER TO postgres;

CREATE FUNCTION public.create_ubii_notification(p_profile_id uuid, p_title character varying, p_body text, p_type character varying, p_metadata jsonb DEFAULT '{}'::jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_id UUID;
BEGIN
    INSERT INTO public.ubii_notifications (
        profile_id,
        title,
        body,
        type,
        metadata,
        is_read,
        created_at
    ) VALUES (
        p_profile_id,
        p_title,
        p_body,
        p_type,
        COALESCE(p_metadata, '{}'::jsonb),
        false,
        NOW()
    ) RETURNING id INTO v_id;

    RETURN v_id;
END;
$$;


ALTER FUNCTION public.create_ubii_notification(p_profile_id uuid, p_title character varying, p_body text, p_type character varying, p_metadata jsonb) OWNER TO postgres;

CREATE FUNCTION public.create_ubii_payment_request(p_profile_id uuid, p_amount_usd numeric, p_concept text DEFAULT 'Cobro de fondos'::text, p_expires_in_minutes integer DEFAULT 1440) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_profile RECORD;
    v_bcv_rate NUMERIC;
    v_amount_ves NUMERIC;
    v_request_number VARCHAR(35);
    v_request_id UUID;
    v_expires_at TIMESTAMPTZ;
    v_qr_data JSONB;
BEGIN
    IF p_amount_usd IS NULL OR p_amount_usd <= 0 THEN
        RAISE EXCEPTION 'El monto del cobro debe ser mayor a 0.';
    END IF;

    SELECT * INTO v_profile FROM public.ubii_profiles WHERE id = p_profile_id;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    v_bcv_rate := public.get_bcv_rate();
    v_amount_ves := ROUND(p_amount_usd * v_bcv_rate, 2);
    v_request_number := 'PAY-' || to_char(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(random() * 1000000)::TEXT, 6, '0');
    v_expires_at := NOW() + (COALESCE(p_expires_in_minutes, 1440) || ' minutes')::INTERVAL;
    v_request_id := gen_random_uuid();

    v_qr_data := jsonb_build_object(
        'protocol', 'ubii-pay',
        'version', '1.0',
        'requestId', v_request_id,
        'requestNumber', v_request_number,
        'recipientId', v_profile.id,
        'recipientName', v_profile.full_name,
        'recipientCi', v_profile.cedula_type || '-' || v_profile.cedula_number,
        'amountUsd', p_amount_usd,
        'amountVes', v_amount_ves,
        'bcvRate', v_bcv_rate,
        'concept', COALESCE(p_concept, 'Cobro de fondos'),
        'expiresAt', v_expires_at
    );

    INSERT INTO public.ubii_payment_requests (
        id,
        request_number,
        profile_id,
        amount_usd,
        amount_ves,
        bcv_rate,
        concept,
        qr_code_data,
        status,
        expires_at,
        created_at
    ) VALUES (
        v_request_id,
        v_request_number,
        p_profile_id,
        p_amount_usd,
        v_amount_ves,
        v_bcv_rate,
        COALESCE(p_concept, 'Cobro de fondos'),
        v_qr_data::text,
        'pending',
        v_expires_at,
        NOW()
    );

    RETURN jsonb_build_object(
        'success', true,
        'requestId', v_request_id,
        'requestNumber', v_request_number,
        'amountUsd', p_amount_usd,
        'amountVes', v_amount_ves,
        'bcvRate', v_bcv_rate,
        'concept', p_concept,
        'qrCodeData', v_qr_data::text,
        'expiresAt', v_expires_at,
        'createdAt', NOW()
    );
END;
$$;


ALTER FUNCTION public.create_ubii_payment_request(p_profile_id uuid, p_amount_usd numeric, p_concept text, p_expires_in_minutes integer) OWNER TO postgres;

CREATE FUNCTION public.fulfill_ubii_payment_request(p_request_id uuid, p_payer_profile_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $_$
DECLARE
    v_req RECORD;
    v_payer RECORD;
    v_payee RECORD;
    v_payer_line RECORD;
    v_payee_line RECORD;
BEGIN
    -- 1. Bloquear solicitud de cobro
    SELECT * INTO v_req
    FROM public.ubii_payment_requests
    WHERE id = p_request_id
    FOR UPDATE;

    IF v_req.id IS NULL THEN
        RAISE EXCEPTION 'Solicitud de cobro no encontrada.';
    END IF;

    IF v_req.status = 'paid' THEN
        RAISE EXCEPTION 'Esta solicitud de cobro ya fue pagada con anterioridad.';
    END IF;

    IF v_req.status != 'pending' THEN
        RAISE EXCEPTION 'Esta solicitud de cobro no está activa (estado: %).', v_req.status;
    END IF;

    IF v_req.expires_at < NOW() THEN
        UPDATE public.ubii_payment_requests SET status = 'expired' WHERE id = v_req.id;
        RAISE EXCEPTION 'La solicitud de cobro ha expirado.';
    END IF;

    IF v_req.profile_id = p_payer_profile_id THEN
        RAISE EXCEPTION 'No puedes pagar tu propia solicitud de cobro.';
    END IF;

    -- 2. Cargar perfiles
    SELECT * INTO v_payer FROM public.ubii_profiles WHERE id = p_payer_profile_id;
    SELECT * INTO v_payee FROM public.ubii_profiles WHERE id = v_req.profile_id;

    IF v_payer.id IS NULL OR v_payee.id IS NULL THEN
        RAISE EXCEPTION 'Perfiles de usuario inválidos.';
    END IF;

    -- 3. Bloqueo pesimista determinista
    IF v_payer.id < v_payee.id THEN
        SELECT * INTO v_payer_line FROM public.ubii_credit_lines WHERE profile_id = v_payer.id FOR UPDATE;
        SELECT * INTO v_payee_line FROM public.ubii_credit_lines WHERE profile_id = v_payee.id FOR UPDATE;
    ELSE
        SELECT * INTO v_payee_line FROM public.ubii_credit_lines WHERE profile_id = v_payee.id FOR UPDATE;
        SELECT * INTO v_payer_line FROM public.ubii_credit_lines WHERE profile_id = v_payer.id FOR UPDATE;
    END IF;

    IF v_payer_line.status != 'active' OR v_payee_line.status != 'active' THEN
        RAISE EXCEPTION 'Uno de los usuarios posee la cuenta inactiva o suspendida.';
    END IF;

    IF v_payer_line.available_limit < v_req.amount_usd THEN
        RAISE EXCEPTION 'Saldo insuficiente ($% USD). Requerido: $% USD.', v_payer_line.available_limit, v_req.amount_usd;
    END IF;

    -- 4. Transferir fondos
    UPDATE public.ubii_credit_lines
    SET available_limit = available_limit - v_req.amount_usd,
        updated_at = NOW()
    WHERE id = v_payer_line.id;

    UPDATE public.ubii_credit_lines
    SET available_limit = available_limit + v_req.amount_usd,
        updated_at = NOW()
    WHERE id = v_payee_line.id;

    -- 5. Actualizar solicitud
    UPDATE public.ubii_payment_requests
    SET status = 'paid',
        payer_id = v_payer.id,
        paid_at = NOW()
    WHERE id = v_req.id;

    -- 6. Insertar movimientos en ubii_transactions
    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        v_payer.id,
        'payment_request_paid',
        'Pago por QR a ' || v_payee.full_name,
        'Pago de cobro QR #' || v_req.request_number || ' - ' || v_req.concept,
        v_req.amount_usd,
        false,
        NOW()
    );

    INSERT INTO public.ubii_transactions (
        profile_id, type, title, description, amount, positive, created_at
    ) VALUES (
        v_payee.id,
        'payment_request_received',
        'Cobro recibido de ' || v_payer.full_name,
        'Cobro mediante QR #' || v_req.request_number || ' pagado por ' || v_payer.full_name,
        v_req.amount_usd,
        true,
        NOW()
    );

    -- 7. Notificaciones
    PERFORM public.create_ubii_notification(
        v_payer.id,
        'Pago de QR Realizado',
        'Pagaste $' || v_req.amount_usd || ' USD a ' || v_payee.full_name || ' (' || v_req.concept || ').',
        'payment',
        jsonb_build_object('requestId', v_req.id, 'requestNumber', v_req.request_number)
    );

    PERFORM public.create_ubii_notification(
        v_payee.id,
        '¡Cobro QR Pagado!',
        v_payer.full_name || ' ha pagado tu solicitud de cobro por $' || v_req.amount_usd || ' USD.',
        'payment',
        jsonb_build_object('requestId', v_req.id, 'requestNumber', v_req.request_number)
    );

    -- 8. Auditoría
    PERFORM public.log_ubii_audit(
        'FULFILL_PAYMENT_REQUEST',
        'transaction',
        v_payer.id,
        v_payee.id,
        'ubii_payment_requests',
        v_req.id,
        NULL,
        jsonb_build_object('amount_usd', v_req.amount_usd, 'status', 'paid')
    );

    RETURN jsonb_build_object(
        'success', true,
        'requestId', v_req.id,
        'requestNumber', v_req.request_number,
        'amountUsd', v_req.amount_usd,
        'recipient', jsonb_build_object('id', v_payee.id, 'name', v_payee.full_name),
        'paidAt', NOW()
    );
END;
$_$;


ALTER FUNCTION public.fulfill_ubii_payment_request(p_request_id uuid, p_payer_profile_id uuid) OWNER TO postgres;

CREATE FUNCTION public.get_bcv_rate() RETURNS numeric
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE
    v_rate NUMERIC;
BEGIN
    SELECT (value->>'rate')::numeric INTO v_rate
    FROM public.ubii_system_settings
    WHERE key = 'bcv_rate';

    IF v_rate IS NULL OR v_rate <= 0 THEN
        RETURN 45.85; -- Valor de contingencia seguro
    END IF;

    RETURN v_rate;
END;
$$;


ALTER FUNCTION public.get_bcv_rate() OWNER TO postgres;

CREATE FUNCTION public.get_system_setting(p_key character varying) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE
    v_val JSONB;
BEGIN
    SELECT value INTO v_val
    FROM public.ubii_system_settings
    WHERE key = p_key;

    RETURN v_val;
END;
$$;


ALTER FUNCTION public.get_system_setting(p_key character varying) OWNER TO postgres;

CREATE FUNCTION public.get_ubii_notifications(p_profile_id uuid, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_unread_count INT;
    v_total INT;
    v_notifications JSONB;
BEGIN
    SELECT COUNT(*) INTO v_unread_count
    FROM public.ubii_notifications
    WHERE profile_id = p_profile_id AND is_read = false;

    SELECT COUNT(*) INTO v_total
    FROM public.ubii_notifications
    WHERE profile_id = p_profile_id;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', n.id,
                'title', n.title,
                'body', n.body,
                'type', n.type,
                'metadata', n.metadata,
                'isRead', n.is_read,
                'createdAt', n.created_at
            ) ORDER BY n.created_at DESC
        ), '[]'::jsonb
    ) INTO v_notifications
    FROM (
        SELECT *
        FROM public.ubii_notifications
        WHERE profile_id = p_profile_id
        ORDER BY created_at DESC
        LIMIT p_limit OFFSET p_offset
    ) n;

    RETURN jsonb_build_object(
        'unreadCount', v_unread_count,
        'total', v_total,
        'notifications', v_notifications
    );
END;
$$;


ALTER FUNCTION public.get_ubii_notifications(p_profile_id uuid, p_limit integer, p_offset integer) OWNER TO postgres;

CREATE FUNCTION public.get_ubii_staff_portfolio(p_staff_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE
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


ALTER FUNCTION public.get_ubii_staff_portfolio(p_staff_id uuid) OWNER TO postgres;

CREATE FUNCTION public.get_ubii_user_data(p_auth_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
    v_profile RECORD;
    v_credit_line RECORD;
    v_active_loan JSONB;
    v_transactions JSONB;
    v_unread_notifications_count INT := 0;
    v_bcv_rate NUMERIC;
    v_result JSONB;
    v_caller UUID;
BEGIN
    -- Identidad de quien llama (claim "sub" del JWT de Supabase).
    -- NULL cuando se invoca desde el backend como rol postgres.
    v_caller := NULLIF(
        current_setting('request.jwt.claim.sub', TRUE),
        ''
    )::uuid;

    -- Si hay una sesion de navegador, solo puede consultar su propio dashboard.
    IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
        RAISE EXCEPTION
            'Acceso denegado: el dashboard solicitado no corresponde a la sesion activa.'
            USING ERRCODE = '42501';
    END IF;

    -- Sin sesion de navegador: solo el backend (rol postgres / service_role).
    --
    -- OJO: `current_setting('role')` devuelve 'none' dentro de una conexion
    -- del pool `pg` con rol postgres, porque el rol no se fija con SET ROLE.
    -- Por eso la deteccion se hace con `session_user` (el usuario que abrio
    -- la conexion), que si refleja el rol real.
    IF v_caller IS NULL
       AND session_user NOT IN ('postgres', 'supabase_admin')
       AND current_setting('role', TRUE) NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
        RAISE EXCEPTION
            'Acceso denegado: se requiere sesion valida para consultar el dashboard.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_profile
    FROM public.ubii_profiles
    WHERE auth_user_id = p_auth_user_id;

    IF v_profile.id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_credit_line
    FROM public.ubii_credit_lines
    WHERE profile_id = v_profile.id;

    SELECT jsonb_build_object(
        'id', l.id,
        'loanNumber', l.loan_number,
        'amount', l.amount,
        'totalDue', l.total_amount,
        'remainingAmount', l.remaining_amount,
        'termWeeks', l.term_weeks,
        'startDate', l.created_at::date,
        'status', l.status,
        'installments', COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', i.id,
                        'number', i.installment_number,
                        'totalInstallments', i.total_installments,
                        'dueDate', i.due_date,
                        'amount', i.amount,
                        'amountPaid', i.amount_paid,
                        'status', i.status
                    ) ORDER BY i.installment_number
                )
                FROM public.ubii_installments i
                WHERE i.loan_id = l.id
            ), '[]'::jsonb
        )
    ) INTO v_active_loan
    FROM public.ubii_loans l
    WHERE l.profile_id = v_profile.id AND l.status IN ('active', 'in_review')
    ORDER BY l.created_at DESC
    LIMIT 1;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', t.id,
                'type', t.type,
                'title', t.title,
                'description', t.description,
                'date', to_char(t.created_at, 'DD Mon, YYYY'),
                'amount', t.amount,
                'positive', t.positive
            ) ORDER BY t.created_at DESC
        ), '[]'::jsonb
    ) INTO v_transactions
    FROM (
        SELECT t.* FROM public.ubii_transactions t
        WHERE t.profile_id = v_profile.id
        ORDER BY t.created_at DESC
        LIMIT 20
    ) t;

    SELECT COUNT(*) INTO v_unread_notifications_count
    FROM public.ubii_notifications
    WHERE profile_id = v_profile.id AND is_read = false;

    v_bcv_rate := public.get_bcv_rate();

    v_result := jsonb_build_object(
        'profile', jsonb_build_object(
            'id', v_profile.id,
            'name', v_profile.full_name,
            'firstName', v_profile.first_name,
            'lastName', v_profile.last_name,
            'ci', v_profile.cedula_type || '-' || v_profile.cedula_number,
            'cedulaType', v_profile.cedula_type,
            'cedulaNumber', v_profile.cedula_number,
            'phone', v_profile.phone,
            'email', v_profile.email,
            'occupation', v_profile.occupation,
            'monthlyIncome', v_profile.monthly_income,
            'kycStatus', COALESCE(v_profile.kyc_status, 'approved'),
            'tier', COALESCE(v_credit_line.tier, 'bronce'),
            'tierName', CASE
                WHEN v_credit_line.tier = 'bronce' THEN 'Semilla (Bronce)'
                WHEN v_credit_line.tier = 'plata' THEN 'Crecimiento (Plata)'
                WHEN v_credit_line.tier = 'oro' THEN 'Consolidado (Oro)'
                WHEN v_credit_line.tier = 'platino' THEN 'Titanio (Platino)'
                ELSE 'Semilla (Bronce)'
            END,
            'availableLimit', COALESCE(v_credit_line.available_limit, 50.00),
            'totalLimit', COALESCE(v_credit_line.total_limit, 50.00),
            'nextTierLimit', CASE
                WHEN v_credit_line.tier = 'bronce' THEN 150.00
                WHEN v_credit_line.tier = 'plata' THEN 400.00
                WHEN v_credit_line.tier = 'oro' THEN 1000.00
                ELSE 2000.00
            END,
            'score', COALESCE(v_credit_line.credit_score, 350),
            'streak', COALESCE(v_credit_line.payment_streak, 0),
            'paymentsToNextTier', COALESCE(v_credit_line.payments_to_next_tier, 3),
            'activeLoanAmount', COALESCE(v_credit_line.active_loan_amount, 0.00),
            'creditLineStatus', COALESCE(v_credit_line.status, 'active')
        ),
        'activeLoan', v_active_loan,
        'transactions', v_transactions,
        'unreadNotificationsCount', v_unread_notifications_count,
        'bcvRate', v_bcv_rate
    );

    RETURN v_result;
END;
$$;


ALTER FUNCTION public.get_ubii_user_data(p_auth_user_id uuid) OWNER TO postgres;

CREATE FUNCTION public.log_ubii_audit(p_action character varying, p_category character varying, p_performed_by uuid, p_target_profile_id uuid, p_entity_type character varying, p_entity_id uuid, p_old_values jsonb DEFAULT NULL::jsonb, p_new_values jsonb DEFAULT NULL::jsonb, p_metadata jsonb DEFAULT '{}'::jsonb, p_ip_address character varying DEFAULT NULL::character varying, p_user_agent text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_log_id UUID;
BEGIN
    INSERT INTO public.ubii_audit_logs (
        action,
        category,
        performed_by,
        target_profile_id,
        entity_type,
        entity_id,
        old_values,
        new_values,
        metadata,
        ip_address,
        user_agent,
        created_at
    ) VALUES (
        p_action,
        p_category,
        p_performed_by,
        p_target_profile_id,
        p_entity_type,
        p_entity_id,
        p_old_values,
        p_new_values,
        p_metadata,
        p_ip_address,
        p_user_agent,
        NOW()
    ) RETURNING id INTO v_log_id;

    RETURN v_log_id;
END;
$$;


ALTER FUNCTION public.log_ubii_audit(p_action character varying, p_category character varying, p_performed_by uuid, p_target_profile_id uuid, p_entity_type character varying, p_entity_id uuid, p_old_values jsonb, p_new_values jsonb, p_metadata jsonb, p_ip_address character varying, p_user_agent text) OWNER TO postgres;

CREATE FUNCTION public.lookup_ubii_login(p_identifier character varying) RETURNS TABLE(email character varying, phone character varying, full_name character varying)
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_digits VARCHAR(30);
    v_trimmed VARCHAR(120);
BEGIN
    v_trimmed := TRIM(p_identifier);
    v_digits := REGEXP_REPLACE(v_trimmed, '[^\d]', '', 'g');

    RETURN QUERY
    SELECT p.email, p.phone, p.full_name
    FROM public.ubii_profiles p
    WHERE (v_digits <> '' AND (p.cedula_number = v_digits OR p.phone = v_digits))
       OR p.cedula_number = v_trimmed
       OR (p.cedula_type || '-' || p.cedula_number) = UPPER(v_trimmed)
       OR p.phone = v_trimmed
       OR p.email = LOWER(v_trimmed)
    LIMIT 1;
END;
$$;


ALTER FUNCTION public.lookup_ubii_login(p_identifier character varying) OWNER TO postgres;

CREATE FUNCTION public.lookup_ubii_login_email(p_identifier character varying) RETURNS TABLE(email character varying)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
    v_trimmed VARCHAR(120);
    v_digits VARCHAR(30);
    v_email VARCHAR;
BEGIN
    v_trimmed := TRIM(p_identifier);
    v_digits := REGEXP_REPLACE(v_trimmed, '[^\d]', '', 'g');

    SELECT LOWER(p.email) INTO v_email
    FROM public.ubii_profiles p
    WHERE (v_digits <> '' AND (p.cedula_number = v_digits OR p.phone = v_digits))
       OR p.cedula_number = v_trimmed
       OR (p.cedula_type || '-' || p.cedula_number) = UPPER(v_trimmed)
       OR p.phone = v_trimmed
       OR p.email = LOWER(v_trimmed)
    LIMIT 1;

    IF v_email IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY SELECT v_email;
END;
$$;


ALTER FUNCTION public.lookup_ubii_login_email(p_identifier character varying) OWNER TO postgres;

CREATE FUNCTION public.mark_notifications_read(p_profile_id uuid, p_notification_ids uuid[] DEFAULT NULL::uuid[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_affected INT;
BEGIN
    IF p_notification_ids IS NULL OR array_length(p_notification_ids, 1) IS NULL THEN
        UPDATE public.ubii_notifications
        SET is_read = true
        WHERE profile_id = p_profile_id AND is_read = false;
        GET DIAGNOSTICS v_affected = ROW_COUNT;
    ELSE
        UPDATE public.ubii_notifications
        SET is_read = true
        WHERE profile_id = p_profile_id AND id = ANY(p_notification_ids);
        GET DIAGNOSTICS v_affected = ROW_COUNT;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'markedCount', v_affected
    );
END;
$$;


ALTER FUNCTION public.mark_notifications_read(p_profile_id uuid, p_notification_ids uuid[]) OWNER TO postgres;

CREATE FUNCTION public.pay_ubii_installment(p_loan_id uuid, p_installment_id uuid, p_payment_method character varying, p_reference_number character varying, p_bank_origin character varying DEFAULT 'Banesco'::character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $_$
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
    v_result JSONB;
BEGIN
    -- 1. Validaciones de entrada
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

    -- Validación de formato para Pago Móvil
    IF p_payment_method = 'pago_movil' AND v_clean_ref !~* '^(PM-)?[0-9]{4,15}$' THEN
        RAISE EXCEPTION 'El formato de referencia de Pago Móvil es inválido. Debe contener entre 4 y 15 dígitos numéricos.';
    END IF;

    -- 2. Bloquear cuota pesimistamente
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

    -- 3. Bloquear préstamo pesimistamente
    SELECT * INTO v_loan
    FROM public.ubii_loans
    WHERE id = p_loan_id
    FOR UPDATE;

    IF v_loan.id IS NULL THEN
        RAISE EXCEPTION 'Préstamo no encontrado.';
    END IF;

    v_profile_id := v_loan.profile_id;

    -- 4. Bloquear línea de crédito pesimistamente
    SELECT * INTO v_credit_line
    FROM public.ubii_credit_lines
    WHERE profile_id = v_profile_id
    FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Línea de crédito no encontrada para el usuario.';
    END IF;

    -- 5. Manejo idempotente de comprobante en ubii_payments (Anti Replay Attack)
    SELECT * INTO v_existing_payment
    FROM public.ubii_payments
    WHERE bank_origin = v_bank_origin
      AND reference_number = v_clean_ref
    FOR UPDATE;

    IF v_existing_payment.id IS NOT NULL THEN
        IF v_existing_payment.status = 'approved' THEN
            RAISE EXCEPTION 'Esta referencia bancaria (%) ya fue registrada y conciliada previamente para el banco %.', v_clean_ref, v_bank_origin;
        END IF;

        UPDATE public.ubii_payments
        SET status = 'approved',
            loan_id = p_loan_id,
            profile_id = v_profile_id,
            amount = v_installment.amount,
            payment_method = COALESCE(p_payment_method, payment_method),
            updated_at = NOW()
        WHERE id = v_existing_payment.id;

        v_payment_id := v_existing_payment.id;
    ELSE
        INSERT INTO public.ubii_payments (
            loan_id,
            profile_id,
            amount,
            payment_method,
            bank_origin,
            reference_number,
            status,
            created_at,
            updated_at
        ) VALUES (
            p_loan_id,
            v_profile_id,
            v_installment.amount,
            COALESCE(p_payment_method, 'pago_movil'),
            v_bank_origin,
            v_clean_ref,
            'approved',
            NOW(),
            NOW()
        ) RETURNING id INTO v_payment_id;
    END IF;

    -- 6. Marcar cuota como pagada
    UPDATE public.ubii_installments
    SET status = 'paid',
        amount_paid = v_installment.amount,
        paid_at = NOW()
    WHERE id = p_installment_id;

    -- 7. Activar siguiente cuota a 'due_soon' si está 'pending'
    UPDATE public.ubii_installments
    SET status = 'due_soon'
    WHERE loan_id = p_loan_id
      AND installment_number = v_installment.installment_number + 1
      AND status = 'pending';

    -- 8. Actualizar saldo remanente del préstamo
    v_remaining_amount := GREATEST(0, v_loan.remaining_amount - v_installment.amount);
    UPDATE public.ubii_loans
    SET remaining_amount = v_remaining_amount,
        updated_at = NOW()
    WHERE id = p_loan_id;

    -- Verificar si todas las cuotas del préstamo quedaron pagadas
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

    -- 9. Máquina de Estados de Gamificación & Scoring (+25 pts por cuota)
    v_new_streak := v_credit_line.payment_streak + 1;
    v_new_score := LEAST(1000, v_credit_line.credit_score + 25);

    -- Evaluación y Ascenso de Tiers Crediticios:
    -- Bronce ($50) -> Plata ($150) al cumplir 3 pagos (streak >= 3)
    -- Plata ($150) -> Oro ($400) al cumplir 6 pagos (streak >= 6)
    -- Oro ($400) -> Platino ($1000) al cumplir 10 pagos (streak >= 10)
    IF v_credit_line.tier = 'bronce' AND v_new_streak >= 3 THEN
        v_level_up := true;
        v_new_tier := 'plata';
        v_new_limit := 150.00;
        v_next_payments_to_tier := 3;
        v_new_score := LEAST(1000, v_new_score + 50);
    ELSIF v_credit_line.tier = 'plata' AND v_new_streak >= 6 THEN
        v_level_up := true;
        v_new_tier := 'oro';
        v_new_limit := 400.00;
        v_next_payments_to_tier := 4;
        v_new_score := LEAST(1000, v_new_score + 75);
    ELSIF v_credit_line.tier = 'oro' AND v_new_streak >= 10 THEN
        v_level_up := true;
        v_new_tier := 'platino';
        v_new_limit := 1000.00;
        v_next_payments_to_tier := 0;
        v_new_score := LEAST(1000, v_new_score + 100);
    ELSE
        v_new_tier := v_credit_line.tier;
        v_new_limit := v_credit_line.total_limit;
        v_next_payments_to_tier := GREATEST(0, v_credit_line.payments_to_next_tier - 1);
    END IF;

    -- Recálculo de cupo disponible desbloqueado y deuda activa
    v_new_active_loan := GREATEST(0, v_credit_line.active_loan_amount - v_installment.amount);
    IF v_level_up THEN
        v_new_available_limit := GREATEST(0, v_new_limit - v_new_active_loan);
    ELSE
        v_new_available_limit := LEAST(v_new_limit, v_credit_line.available_limit + v_installment.amount);
    END IF;

    -- Actualizar línea de crédito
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

    -- 10. Registrar transacción en historial
    INSERT INTO public.ubii_transactions (
        profile_id,
        type,
        title,
        description,
        amount,
        positive,
        created_at
    ) VALUES (
        v_profile_id,
        'repayment',
        'Pago Cuota #' || v_installment.installment_number,
        'Ref: ' || v_clean_ref || ' - ' || v_bank_origin || ' (Racha: ' || v_new_streak || ')',
        v_installment.amount,
        false,
        NOW()
    );

    IF v_level_up THEN
        INSERT INTO public.ubii_transactions (
            profile_id,
            type,
            title,
            description,
            amount,
            positive,
            created_at
        ) VALUES (
            v_profile_id,
            'level_up',
            '¡Ascenso a Nivel ' || UPPER(v_new_tier) || '!',
            'Nuevo límite de crédito desbloqueado: $' || v_new_limit || ' USD',
            v_new_limit,
            true,
            NOW()
        );

        PERFORM public.create_ubii_notification(
            v_profile_id,
            '¡Felicidades! Subiste a Nivel ' || UPPER(v_new_tier),
            'Tu puntualidad ha sido premiada. Tu nuevo cupo es de $' || v_new_limit || ' USD.',
            'loan',
            jsonb_build_object(
                'newTier', v_new_tier,
                'newLimit', v_new_limit,
                'newScore', v_new_score
            )
        );
    END IF;

    PERFORM public.create_ubii_notification(
        v_profile_id,
        'Cuota #' || v_installment.installment_number || ' Liquidada',
        'Pago conciliado exitosamente. +25 Puntos de Score ganados.',
        'payment',
        jsonb_build_object(
            'loanId', p_loan_id,
            'amountPaid', v_installment.amount,
            'referenceNumber', v_clean_ref
        )
    );

    SELECT jsonb_build_object(
        'success', true,
        'paymentId', v_payment_id,
        'amountPaid', v_installment.amount,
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
$_$;


ALTER FUNCTION public.pay_ubii_installment(p_loan_id uuid, p_installment_id uuid, p_payment_method character varying, p_reference_number character varying, p_bank_origin character varying) OWNER TO postgres;

CREATE FUNCTION public.record_ubii_field_collection(p_payment_id uuid, p_staff_id uuid, p_amount numeric, p_method character varying DEFAULT 'efectivo_campo'::character varying, p_notes text DEFAULT NULL::text, p_reference character varying DEFAULT NULL::character varying) RETURNS jsonb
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


ALTER FUNCTION public.record_ubii_field_collection(p_payment_id uuid, p_staff_id uuid, p_amount numeric, p_method character varying, p_notes text, p_reference character varying) OWNER TO postgres;

CREATE FUNCTION public.register_ubii_user(p_auth_user_id uuid, p_cedula_type character varying, p_cedula_number character varying, p_first_name character varying, p_last_name character varying, p_phone character varying, p_email character varying, p_occupation character varying, p_monthly_income numeric, p_birth_date date, p_device_fingerprint character varying, p_ip_address character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
    v_profile_id UUID;
    v_credit_line_id UUID;
    v_caller UUID;
BEGIN
    v_caller := NULLIF(
        current_setting('request.jwt.claim.sub', TRUE),
        ''
    )::uuid;

    IF v_caller IS NOT NULL AND v_caller <> p_auth_user_id THEN
        RAISE EXCEPTION
            'Acceso denegado: no se puede registrar un perfil ajeno a la sesion activa.'
            USING ERRCODE = '42501';
    END IF;

    IF EXISTS (SELECT 1 FROM public.ubii_profiles WHERE auth_user_id = p_auth_user_id) THEN
        RAISE EXCEPTION 'Este usuario ya tiene un perfil registrado.';
    END IF;

    INSERT INTO public.ubii_profiles (
        auth_user_id, cedula_type, cedula_number, first_name, last_name,
        phone, email, occupation, monthly_income, birth_date,
        device_fingerprint, ip_address, kyc_status
    ) VALUES (
        p_auth_user_id, p_cedula_type, p_cedula_number, p_first_name, p_last_name,
        p_phone, LOWER(p_email), p_occupation, COALESCE(p_monthly_income, 250.00), p_birth_date,
        p_device_fingerprint, p_ip_address, 'pending_review'
    )
    RETURNING id INTO v_profile_id;

    INSERT INTO public.ubii_credit_lines (
        profile_id, tier, total_limit, available_limit,
        active_loan_amount, credit_score, payment_streak, payments_to_next_tier, status
    ) VALUES (
        v_profile_id, 'bronce', 50.00, 50.00, 0.00, 350, 0, 3, 'suspended'
    )
    RETURNING id INTO v_credit_line_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'profile', jsonb_build_object(
            'id', v_profile_id,
            'auth_user_id', p_auth_user_id,
            'full_name', p_first_name || ' ' || p_last_name,
            'cedula', p_cedula_type || '-' || p_cedula_number,
            'phone', p_phone,
            'email', LOWER(p_email),
            'kyc_status', 'pending_review'
        ),
        'creditLine', jsonb_build_object(
            'id', v_credit_line_id,
            'tier', 'bronce',
            'total_limit', 50.00,
            'available_limit', 50.00,
            'status', 'suspended'
        )
    );
END;
$$;


ALTER FUNCTION public.register_ubii_user(p_auth_user_id uuid, p_cedula_type character varying, p_cedula_number character varying, p_first_name character varying, p_last_name character varying, p_phone character varying, p_email character varying, p_occupation character varying, p_monthly_income numeric, p_birth_date date, p_device_fingerprint character varying, p_ip_address character varying) OWNER TO postgres;

CREATE FUNCTION public.reject_ubii_kyc(p_profile_id uuid, p_reason text, p_reviewer_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_profile RECORD;
    v_old_kyc_status VARCHAR;
BEGIN
    SELECT * INTO v_profile FROM public.ubii_profiles WHERE id = p_profile_id FOR UPDATE;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    v_old_kyc_status := v_profile.kyc_status;

    -- 1. Actualizar estado de perfil
    UPDATE public.ubii_profiles
    SET kyc_status = 'rejected',
        updated_at = NOW()
    WHERE id = p_profile_id;

    -- 2. Suspender línea de crédito
    UPDATE public.ubii_credit_lines
    SET status = 'suspended',
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    -- 3. Actualizar cola de verificación
    UPDATE public.ubii_kyc_verifications
    SET status = 'rejected',
        rejection_reason = p_reason,
        reviewer_id = p_reviewer_id,
        reviewed_at = NOW(),
        updated_at = NOW()
    WHERE profile_id = p_profile_id;

    -- 4. Enviar Notificación In-App al usuario
    PERFORM public.create_ubii_notification(
        p_profile_id,
        'Verificación de Identidad Rechazada',
        'Tu verificación no pudo ser aprobada: ' || p_reason || '. Puedes volver a enviar tus fotos legibles desde tu perfil.',
        'kyc',
        jsonb_build_object('status', 'rejected', 'reason', p_reason)
    );

    -- 5. Registrar en Auditoría
    PERFORM public.log_ubii_audit(
        'REJECT_KYC',
        'compliance',
        p_reviewer_id,
        p_profile_id,
        'ubii_kyc_verifications',
        NULL,
        jsonb_build_object('kyc_status', v_old_kyc_status),
        jsonb_build_object('kyc_status', 'rejected', 'reason', p_reason)
    );

    RETURN jsonb_build_object(
        'success', true,
        'status', 'rejected',
        'reason', p_reason
    );
END;
$$;


ALTER FUNCTION public.reject_ubii_kyc(p_profile_id uuid, p_reason text, p_reviewer_id uuid) OWNER TO postgres;

CREATE FUNCTION public.report_ubii_payment(p_loan_id uuid, p_installment_id uuid, p_reference_number character varying, p_bank_origin character varying DEFAULT 'Banesco'::character varying, p_amount numeric DEFAULT NULL::numeric, p_payment_method character varying DEFAULT 'pago_movil'::character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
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


ALTER FUNCTION public.report_ubii_payment(p_loan_id uuid, p_installment_id uuid, p_reference_number character varying, p_bank_origin character varying, p_amount numeric, p_payment_method character varying) OWNER TO postgres;

CREATE FUNCTION public.request_ubii_loan(p_profile_id uuid, p_amount numeric, p_term_weeks integer DEFAULT 4, p_bank_account_id uuid DEFAULT NULL::uuid, p_disbursement_method character varying DEFAULT 'pago_movil'::character varying, p_disbursement_bank character varying DEFAULT NULL::character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $_$
DECLARE
    v_credit_line RECORD;
    v_profile RECORD;
    v_bank_account RECORD;
    v_loan_id UUID;
    v_loan_number VARCHAR(30);
    v_disbursement_ref VARCHAR(50);
    v_weekly_installment NUMERIC;
    v_due_date DATE;
    v_selected_bank_code VARCHAR(10);
    v_selected_phone VARCHAR(20);
    v_selected_acc_num VARCHAR(30);
    v_selected_method VARCHAR(30);
    i INT;
    v_result JSONB;
BEGIN
    -- 1. Check profile
    SELECT * INTO v_profile FROM public.ubii_profiles WHERE id = p_profile_id;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    IF v_profile.kyc_status != 'approved' THEN
        RAISE EXCEPTION 'Tu identidad KYC debe estar aprobada por la Mesa de Control antes de solicitar un desembolso.';
    END IF;

    -- 2. Verify Bank Account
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
    v_selected_phone := v_bank_account.phone;
    v_selected_acc_num := v_bank_account.account_number;
    v_selected_method := v_bank_account.account_type;

    -- 3. Check credit line
    SELECT * INTO v_credit_line
    FROM public.ubii_credit_lines
    WHERE profile_id = p_profile_id
    FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Línea de crédito no encontrada.';
    END IF;

    IF v_credit_line.status != 'active' THEN
        RAISE EXCEPTION 'La línea de crédito está suspendida o inactiva.';
    END IF;

    IF v_credit_line.available_limit < p_amount THEN
        RAISE EXCEPTION 'Monto solicitado ($%s) excede tu crédito disponible ($%s).', p_amount, v_credit_line.available_limit;
    END IF;

    -- Check if user already has an active loan
    IF EXISTS (SELECT 1 FROM public.ubii_loans WHERE profile_id = p_profile_id AND status = 'active') THEN
        RAISE EXCEPTION 'Ya posees un préstamo activo en curso. Cancela tus cuotas pendientes para solicitar otro.';
    END IF;

    -- 4. Generate loan number and bank liquidation reference
    v_loan_number := 'UBI-' || TO_CHAR(NOW(), 'YYMM') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');
    v_disbursement_ref := 'TRANSF-' || TO_CHAR(NOW(), 'YYMMDD') || '-' || LPAD(FLOOR(RANDOM() * 1000000)::TEXT, 6, '0');

    -- Insert Loan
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
        status
    ) VALUES (
        v_loan_number,
        p_profile_id,
        p_amount,
        0.00,
        0.00,
        p_amount,
        p_amount,
        p_term_weeks,
        v_selected_method,
        v_selected_bank_code,
        v_selected_phone,
        v_selected_acc_num,
        v_disbursement_ref,
        v_bank_account.id,
        'active'
    ) RETURNING id INTO v_loan_id;

    -- Calculate weekly installments (0% interest)
    v_weekly_installment := ROUND(p_amount / p_term_weeks, 2);

    -- Insert Installments
    FOR i IN 1..p_term_weeks LOOP
        v_due_date := CURRENT_DATE + (i * 7);
        
        -- Adjustment for last installment rounding
        IF i = p_term_weeks THEN
            v_weekly_installment := p_amount - (v_weekly_installment * (p_term_weeks - 1));
        END IF;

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
            v_weekly_installment,
            0.00,
            CASE WHEN i = 1 THEN 'due_soon' ELSE 'pending' END
        );
    END LOOP;

    -- Update Credit Line: available_limit decreases, active_loan_amount increases
    UPDATE public.ubii_credit_lines
    SET available_limit = available_limit - p_amount,
        active_loan_amount = active_loan_amount + p_amount,
        updated_at = NOW()
    WHERE id = v_credit_line.id;

    -- Insert Transaction record
    INSERT INTO public.ubii_transactions (
        profile_id,
        type,
        title,
        description,
        amount,
        positive
    ) VALUES (
        p_profile_id,
        'disbursement',
        'Desembolso Transferido',
        'Liquidado a ' || v_bank_account.bank_name || ' (Ref: ' || v_disbursement_ref || ')',
        p_amount,
        true
    );

    -- Audit log
    INSERT INTO public.ubii_audit_logs (
        action,
        category,
        target_profile_id,
        entity_type,
        metadata
    ) VALUES (
        'LOAN_DISBURSED',
        'financial',
        p_profile_id,
        'Loan',
        jsonb_build_object(
            'loanId', v_loan_id,
            'loanNumber', v_loan_number,
            'amount', p_amount,
            'bankName', v_bank_account.bank_name,
            'bankCode', v_bank_account.bank_code,
            'disbursementRef', v_disbursement_ref,
            'method', v_selected_method
        )
    );

    -- Notification
    PERFORM public.create_ubii_notification(
        p_profile_id,
        '¡Desembolso Liquidado en tu Banco!',
        'Transferimos $' || p_amount || ' a tu cuenta ' || v_bank_account.bank_name || '. Ref: ' || v_disbursement_ref,
        'loan',
        jsonb_build_object(
            'loanId', v_loan_id,
            'disbursementRef', v_disbursement_ref,
            'bankName', v_bank_account.bank_name
        )
    );

    SELECT jsonb_build_object(
        'success', true,
        'loanId', v_loan_id,
        'loanNumber', v_loan_number,
        'amount', p_amount,
        'bankName', v_bank_account.bank_name,
        'bankCode', v_bank_account.bank_code,
        'disbursementRef', v_disbursement_ref,
        'accountHolder', v_bank_account.account_holder_name,
        'method', v_selected_method
    ) INTO v_result;

    RETURN v_result;
END;
$_$;


ALTER FUNCTION public.request_ubii_loan(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_bank_account_id uuid, p_disbursement_method character varying, p_disbursement_bank character varying) OWNER TO postgres;

CREATE FUNCTION public.request_ubii_loan(p_profile_id uuid, p_amount numeric, p_term_weeks integer DEFAULT 4, p_disbursement_method character varying DEFAULT 'pago_movil'::character varying, p_disbursement_bank character varying DEFAULT '0102'::character varying, p_disbursement_phone character varying DEFAULT NULL::character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $_$
DECLARE
    v_credit_line RECORD;
    v_loan_id UUID;
    v_loan_number VARCHAR(30);
    v_weekly_installment NUMERIC;
    v_due_date DATE;
    i INT;
    v_result JSONB;
BEGIN
    -- Check credit line
    SELECT * INTO v_credit_line
    FROM public.ubii_credit_lines
    WHERE profile_id = p_profile_id
    FOR UPDATE;

    IF v_credit_line.id IS NULL THEN
        RAISE EXCEPTION 'Línea de crédito no encontrada.';
    END IF;

    IF v_credit_line.status != 'active' THEN
        RAISE EXCEPTION 'La línea de crédito está suspendida o inactiva.';
    END IF;

    IF v_credit_line.available_limit < p_amount THEN
        RAISE EXCEPTION 'Monto solicitado ($%) excede tu crédito disponible ($%).', p_amount, v_credit_line.available_limit;
    END IF;

    -- Check if user already has an active loan
    IF EXISTS (SELECT 1 FROM public.ubii_loans WHERE profile_id = p_profile_id AND status = 'active') THEN
        RAISE EXCEPTION 'Ya posees un préstamo activo en curso. Cancela tus cuotas pendientes para solicitar otro.';
    END IF;

    -- Generate loan number
    v_loan_number := 'UBI-' || TO_CHAR(NOW(), 'YYMM') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');

    -- Insert Loan (0% interest, gamified micro-loan)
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
        status
    ) VALUES (
        v_loan_number,
        p_profile_id,
        p_amount,
        0.00,
        0.00,
        p_amount,
        p_amount,
        p_term_weeks,
        p_disbursement_method,
        p_disbursement_bank,
        COALESCE(p_disbursement_phone, (SELECT phone FROM public.ubii_profiles WHERE id = p_profile_id)),
        'active'
    )
    RETURNING id INTO v_loan_id;

    -- Generate Installments (Weekly)
    v_weekly_installment := ROUND(p_amount / p_term_weeks, 2);
    FOR i IN 1..p_term_weeks LOOP
        v_due_date := CURRENT_DATE + (i * 7);
        
        -- Adjust last installment for rounding differences
        IF i = p_term_weeks THEN
            v_weekly_installment := p_amount - (v_weekly_installment * (p_term_weeks - 1));
        END IF;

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
            v_weekly_installment,
            0.00,
            CASE WHEN i = 1 THEN 'due_soon' ELSE 'pending' END
        );
    END LOOP;

    -- Update Credit Line: available_limit decreases, active_loan_amount increases
    UPDATE public.ubii_credit_lines
    SET available_limit = available_limit - p_amount,
        active_loan_amount = active_loan_amount + p_amount,
        updated_at = NOW()
    WHERE id = v_credit_line.id;

    -- Insert Transaction record
    INSERT INTO public.ubii_transactions (
        profile_id,
        type,
        title,
        description,
        amount,
        positive
    ) VALUES (
        p_profile_id,
        'disbursement',
        'Desembolso Inmediato',
        'Transferido vía Pago Móvil (' || v_loan_number || ')',
        p_amount,
        true
    );

    SELECT jsonb_build_object(
        'success', true,
        'loanId', v_loan_id,
        'loanNumber', v_loan_number,
        'amount', p_amount
    ) INTO v_result;

    RETURN v_result;
END;
$_$;


ALTER FUNCTION public.request_ubii_loan(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_disbursement_method character varying, p_disbursement_bank character varying, p_disbursement_phone character varying) OWNER TO postgres;

CREATE FUNCTION public.request_ubii_loan_staff(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_bank_account_id uuid, p_disbursement_method character varying DEFAULT 'pago_movil'::character varying, p_disbursement_bank character varying DEFAULT '0102'::character varying, p_staff_id uuid DEFAULT NULL::uuid, p_assigned_by uuid DEFAULT NULL::uuid, p_channel character varying DEFAULT 'pago_movil'::character varying, p_idempotency_key character varying DEFAULT NULL::character varying) RETURNS jsonb
    LANGUAGE plpgsql
    AS $_$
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
$_$;


ALTER FUNCTION public.request_ubii_loan_staff(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_bank_account_id uuid, p_disbursement_method character varying, p_disbursement_bank character varying, p_staff_id uuid, p_assigned_by uuid, p_channel character varying, p_idempotency_key character varying) OWNER TO postgres;

CREATE FUNCTION public.send_ubii_otp(p_identifier character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $_$
DECLARE
    v_code VARCHAR(6);
    v_recent_count INT;
    v_clean_id VARCHAR(120);
BEGIN
    v_clean_id := REGEXP_REPLACE(TRIM(p_identifier), '[^\d]', '', 'g');

    -- Validate Venezuelan mobile carrier prefixes if numeric: 0412, 0414, 0424, 0416, 0426 (11 digits)
    IF p_identifier NOT LIKE '%@%' THEN
        IF v_clean_id !~ '^(0412|0414|0424|0416|0426)\d{7}$' THEN
            RETURN jsonb_build_object(
                'success', false,
                'message', 'Número telefónico inválido. Debe pertenecer a una operadora venezolana (0412, 0414, 0424, 0416 o 0426) con 11 dígitos.'
            );
        END IF;
    ELSE
        v_clean_id := LOWER(TRIM(p_identifier));
    END IF;

    -- Rate limit check: Maximum 5 requests in the last 15 minutes
    SELECT COUNT(*) INTO v_recent_count
    FROM public.ubii_otp_verifications
    WHERE identifier = v_clean_id
      AND created_at > NOW() - INTERVAL '15 minutes';

    IF v_recent_count >= 5 THEN
        RETURN jsonb_build_object(
            'success', false,
            'message', 'Demasiadas solicitudes de código. Por motivos de seguridad bancaria, intenta en 15 minutos.'
        );
    END IF;

    -- Generate 6 digit numeric code
    v_code := LPAD((FLOOR(RANDOM() * 900000) + 100000)::TEXT, 6, '0');

    -- Insert record with 3 minute TTL (180 seconds)
    INSERT INTO public.ubii_otp_verifications (
        identifier,
        otp_code,
        expires_at,
        attempts,
        verified
    ) VALUES (
        v_clean_id,
        v_code,
        NOW() + INTERVAL '3 minutes',
        0,
        FALSE
    );

    RETURN jsonb_build_object(
        'success', true,
        'message', 'Código de seguridad enviado exitosamente',
        'code', v_code,
        'expiresInSeconds', 180
    );
END;
$_$;


ALTER FUNCTION public.send_ubii_otp(p_identifier character varying) OWNER TO postgres;

CREATE FUNCTION public.submit_ubii_kyc(p_profile_id uuid, p_document_photo text, p_selfie_photo text, p_ip_address character varying, p_device_fingerprint character varying, p_cne_match boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
    v_profile RECORD;
    v_caller UUID;
BEGIN
    v_caller := NULLIF(
        current_setting('request.jwt.claim.sub', TRUE),
        ''
    )::uuid;

    IF v_caller IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.ubii_profiles
            WHERE id = p_profile_id AND auth_user_id = v_caller
        ) THEN
            RAISE EXCEPTION
                'Acceso denegado: el perfil indicado no pertenece a la sesion activa.'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT * INTO v_profile
    FROM public.ubii_profiles
    WHERE id = p_profile_id
    FOR UPDATE;

    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION 'Perfil no encontrado.';
    END IF;

    UPDATE public.ubii_profiles
    SET document_photo_url = p_document_photo,
        selfie_photo_url = p_selfie_photo,
        kyc_status = 'pending_review',
        updated_at = NOW()
    WHERE id = p_profile_id;

    UPDATE public.ubii_credit_lines
    SET status = 'suspended'
    WHERE profile_id = p_profile_id;

    INSERT INTO public.ubii_kyc_verifications (
        profile_id, cedula_type, cedula_number, full_name,
        document_photo_url, selfie_photo_url, status,
        ip_address, device_fingerprint, cne_match, submitted_at, updated_at
    ) VALUES (
        p_profile_id, v_profile.cedula_type, v_profile.cedula_number, v_profile.full_name,
        p_document_photo, p_selfie_photo, 'pending_review',
        p_ip_address, p_device_fingerprint, COALESCE(p_cne_match, FALSE), NOW(), NOW()
    )
    ON CONFLICT (profile_id) DO UPDATE SET
        document_photo_url = EXCLUDED.document_photo_url,
        selfie_photo_url = EXCLUDED.selfie_photo_url,
        status = 'pending_review',
        ip_address = EXCLUDED.ip_address,
        device_fingerprint = EXCLUDED.device_fingerprint,
        cne_match = EXCLUDED.cne_match,
        submitted_at = NOW(),
        updated_at = NOW(),
        rejection_reason = NULL,
        reviewed_at = NULL;

    RETURN jsonb_build_object(
        'success', TRUE,
        'profile_id', p_profile_id,
        'status', 'pending_review',
        'message', 'Recaudos recibidos. La mesa de control revisara su identidad.'
    );
END;
$$;


ALTER FUNCTION public.submit_ubii_kyc(p_profile_id uuid, p_document_photo text, p_selfie_photo text, p_ip_address character varying, p_device_fingerprint character varying, p_cne_match boolean) OWNER TO postgres;

CREATE FUNCTION public.transfer_ubii_balance(p_sender_profile_id uuid, p_recipient_identifier character varying, p_amount_usd numeric, p_note text DEFAULT NULL::text, p_idempotency_key character varying DEFAULT NULL::character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $_$
DECLARE
    v_sender RECORD;
    v_recipient RECORD;
    v_sender_line RECORD;
    v_recipient_line RECORD;
    v_clean_ident VARCHAR;
    v_digits_only VARCHAR;
    v_bcv_rate NUMERIC;
    v_fee NUMERIC := 0.00;
    v_total_debit NUMERIC;
    v_amount_ves NUMERIC;
    v_transfer_number VARCHAR(35);
    v_transfer_id UUID;
    v_existing_transfer RECORD;
    v_transfer_limits JSONB;
    v_max_limit NUMERIC;
    v_min_limit NUMERIC;
BEGIN
    -- 1. Validar monto básico
    IF p_amount_usd IS NULL OR p_amount_usd <= 0 THEN
        RAISE EXCEPTION 'El monto a transferir debe ser mayor a 0.';
    END IF;

    -- 2. Validar Idempotencia
    IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) != '' THEN
        SELECT * INTO v_existing_transfer
        FROM public.ubii_transfers
        WHERE idempotency_key = TRIM(p_idempotency_key);

        IF v_existing_transfer.id IS NULL THEN
            -- No existe previa, continuar
            NULL;
        ELSE
            SELECT * INTO v_recipient FROM public.ubii_profiles WHERE id = v_existing_transfer.recipient_id;
            RETURN jsonb_build_object(
                'success', true,
                'idempotent', true,
                'transferId', v_existing_transfer.id,
                'transferNumber', v_existing_transfer.transfer_number,
                'amountUsd', v_existing_transfer.amount_usd,
                'amountVes', v_existing_transfer.amount_ves,
                'bcvRate', v_existing_transfer.bcv_rate,
                'feeUsd', v_existing_transfer.fee_usd,
                'status', v_existing_transfer.status,
                'recipient', jsonb_build_object(
                    'id', v_recipient.id,
                    'name', v_recipient.full_name,
                    'ci', v_recipient.cedula_type || '-' || v_recipient.cedula_number,
                    'phone', v_recipient.phone
                ),
                'createdAt', v_existing_transfer.created_at
            );
        END IF;
    END IF;

    -- 3. Cargar emisor
    SELECT * INTO v_sender
    FROM public.ubii_profiles
    WHERE id = p_sender_profile_id;

    IF v_sender.id IS NULL THEN
        RAISE EXCEPTION 'Perfil de emisor no encontrado.';
    END IF;

    -- 4. Resolver destinatario por Cédula, Teléfono, Correo o UUID
    v_clean_ident := TRIM(p_recipient_identifier);
    v_digits_only := regexp_replace(v_clean_ident, '[^0-9]', '', 'g');

    SELECT * INTO v_recipient
    FROM public.ubii_profiles
    WHERE 
        -- Coincidencia directa por ID si es UUID
        (CASE WHEN v_clean_ident ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' 
              THEN id = v_clean_ident::uuid ELSE false END)
        -- Coincidencia por correo
        OR LOWER(email) = LOWER(v_clean_ident)
        -- Coincidencia por teléfono exacto o numérico
        OR phone = v_clean_ident
        OR (v_digits_only != '' AND regexp_replace(phone, '[^0-9]', '', 'g') = v_digits_only)
        -- Coincidencia por cédula (V-12345678, V12345678, 12345678)
        OR (cedula_type || '-' || cedula_number) = UPPER(v_clean_ident)
        OR (cedula_type || cedula_number) = UPPER(v_clean_ident)
        OR cedula_number = regexp_replace(UPPER(v_clean_ident), '^[VE]-?', '')
    LIMIT 1;

    IF v_recipient.id IS NULL THEN
        RAISE EXCEPTION 'Destinatario no encontrado. Verifica la Cédula, Teléfono o Correo.';
    END IF;

    -- Validar que emisor y receptor sean distintos
    IF v_recipient.id = v_sender.id THEN
        RAISE EXCEPTION 'No puedes transferir saldo a tu propia cuenta.';
    END IF;

    -- Validar estado KYC del destinatario
    IF v_recipient.kyc_status = 'rejected' THEN
        RAISE EXCEPTION 'El destinatario no puede recibir fondos (cuenta rechazada o suspendida).';
    END IF;

    -- 5. Bloqueo pesimista determinista (FOR UPDATE) en orden de UUID para evitar deadlocks
    IF v_sender.id < v_recipient.id THEN
        SELECT * INTO v_sender_line 
        FROM public.ubii_credit_lines 
        WHERE profile_id = v_sender.id 
        FOR UPDATE;

        SELECT * INTO v_recipient_line 
        FROM public.ubii_credit_lines 
        WHERE profile_id = v_recipient.id 
        FOR UPDATE;
    ELSE
        SELECT * INTO v_recipient_line 
        FROM public.ubii_credit_lines 
        WHERE profile_id = v_recipient.id 
        FOR UPDATE;

        SELECT * INTO v_sender_line 
        FROM public.ubii_credit_lines 
        WHERE profile_id = v_sender.id 
        FOR UPDATE;
    END IF;

    IF v_sender_line.id IS NULL OR v_sender_line.status != 'active' THEN
        RAISE EXCEPTION 'Tu línea o billetera está inactiva o suspendida.';
    END IF;

    IF v_recipient_line.id IS NULL OR v_recipient_line.status != 'active' THEN
        RAISE EXCEPTION 'La cuenta del destinatario no se encuentra activa.';
    END IF;

    -- 6. Validar límites del sistema y saldo disponible
    v_transfer_limits := public.get_system_setting('transfer_limits');
    v_min_limit := COALESCE((v_transfer_limits->>'min_transfer')::numeric, 1.00);
    v_max_limit := COALESCE((v_transfer_limits->>v_sender_line.tier)::numeric, 100.00);

    IF p_amount_usd < v_min_limit THEN
        RAISE EXCEPTION 'El monto mínimo de transferencia es de $% USD.', v_min_limit;
    END IF;

    IF p_amount_usd > v_max_limit THEN
        RAISE EXCEPTION 'El monto máximo para tu nivel (%) es de $% USD por operación.', UPPER(v_sender_line.tier), v_max_limit;
    END IF;

    v_total_debit := p_amount_usd + v_fee;

    IF v_sender_line.available_limit < v_total_debit THEN
        RAISE EXCEPTION 'Saldo disponible insuficiente ($% USD). Requerido: $% USD.', 
            v_sender_line.available_limit, v_total_debit;
    END IF;

    -- 7. Obtener tasa BCV y calcular bolívares
    v_bcv_rate := public.get_bcv_rate();
    v_amount_ves := ROUND(p_amount_usd * v_bcv_rate, 2);

    -- 8. Generar número de transferencia único
    v_transfer_number := 'TRF-' || to_char(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(random() * 1000000)::TEXT, 6, '0');

    -- 9. Ejecutar debitación y acreditación atómica
    UPDATE public.ubii_credit_lines
    SET available_limit = available_limit - v_total_debit,
        updated_at = NOW()
    WHERE id = v_sender_line.id;

    UPDATE public.ubii_credit_lines
    SET available_limit = available_limit + p_amount_usd,
        updated_at = NOW()
    WHERE id = v_recipient_line.id;

    -- 10. Registrar la transferencia en ubii_transfers
    INSERT INTO public.ubii_transfers (
        transfer_number,
        sender_id,
        recipient_id,
        amount_usd,
        amount_ves,
        bcv_rate,
        fee_usd,
        note,
        status,
        idempotency_key,
        created_at
    ) VALUES (
        v_transfer_number,
        v_sender.id,
        v_recipient.id,
        p_amount_usd,
        v_amount_ves,
        v_bcv_rate,
        v_fee,
        p_note,
        'completed',
        NULLIF(TRIM(p_idempotency_key), ''),
        NOW()
    ) RETURNING id INTO v_transfer_id;

    -- 11. Generar registros contables en ubii_transactions para ambas partes
    -- Emisor (Débito)
    INSERT INTO public.ubii_transactions (
        profile_id,
        type,
        title,
        description,
        amount,
        positive,
        created_at
    ) VALUES (
        v_sender.id,
        'transfer_sent',
        'Transferencia a ' || v_recipient.full_name,
        'Transferencia P2P a ' || v_recipient.full_name || ' (' || v_recipient.cedula_type || '-' || v_recipient.cedula_number || ')' || 
            CASE WHEN p_note IS NOT NULL AND TRIM(p_note) != '' THEN ' - Motivo: ' || p_note ELSE '' END,
        v_total_debit,
        false,
        NOW()
    );

    -- Receptor (Crédito)
    INSERT INTO public.ubii_transactions (
        profile_id,
        type,
        title,
        description,
        amount,
        positive,
        created_at
    ) VALUES (
        v_recipient.id,
        'transfer_received',
        'Transferencia de ' || v_sender.full_name,
        'Transferencia P2P recibida de ' || v_sender.full_name || ' (' || v_sender.cedula_type || '-' || v_sender.cedula_number || ')' ||
            CASE WHEN p_note IS NOT NULL AND TRIM(p_note) != '' THEN ' - Motivo: ' || p_note ELSE '' END,
        p_amount_usd,
        true,
        NOW()
    );

    -- 12. Generar Notificaciones In-App para ambos usuarios
    PERFORM public.create_ubii_notification(
        v_sender.id,
        'Transferencia Enviada',
        'Has enviado $' || p_amount_usd || ' USD a ' || v_recipient.full_name || ' exitosamente.',
        'transfer',
        jsonb_build_object(
            'transferId', v_transfer_id,
            'transferNumber', v_transfer_number,
            'amountUsd', p_amount_usd,
            'recipientName', v_recipient.full_name
        )
    );

    PERFORM public.create_ubii_notification(
        v_recipient.id,
        '¡Fondos Recibidos!',
        'Recibiste $' || p_amount_usd || ' USD (Bs. ' || to_char(v_amount_ves, 'FM999,999,990.00') || ') de ' || v_sender.full_name || '.',
        'transfer',
        jsonb_build_object(
            'transferId', v_transfer_id,
            'transferNumber', v_transfer_number,
            'amountUsd', p_amount_usd,
            'senderName', v_sender.full_name
        )
    );

    -- 13. Registrar en Auditoría
    PERFORM public.log_ubii_audit(
        'P2P_TRANSFER',
        'transaction',
        v_sender.id,
        v_recipient.id,
        'ubii_transfers',
        v_transfer_id,
        NULL,
        jsonb_build_object(
            'amount_usd', p_amount_usd,
            'amount_ves', v_amount_ves,
            'bcv_rate', v_bcv_rate,
            'fee_usd', v_fee
        )
    );

    -- 14. Retornar resultado consolidado
    RETURN jsonb_build_object(
        'success', true,
        'transferId', v_transfer_id,
        'transferNumber', v_transfer_number,
        'amountUsd', p_amount_usd,
        'amountVes', v_amount_ves,
        'bcvRate', v_bcv_rate,
        'feeUsd', v_fee,
        'recipient', jsonb_build_object(
            'id', v_recipient.id,
            'name', v_recipient.full_name,
            'ci', v_recipient.cedula_type || '-' || v_recipient.cedula_number,
            'phone', v_recipient.phone
        ),
        'newAvailableLimit', (v_sender_line.available_limit - v_total_debit),
        'createdAt', NOW()
    );
END;
$_$;


ALTER FUNCTION public.transfer_ubii_balance(p_sender_profile_id uuid, p_recipient_identifier character varying, p_amount_usd numeric, p_note text, p_idempotency_key character varying) OWNER TO postgres;

CREATE FUNCTION public.update_bcv_rate(p_rate numeric, p_admin_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_old_rate NUMERIC;
    v_old_val JSONB;
    v_new_val JSONB;
BEGIN
    IF p_rate IS NULL OR p_rate <= 0 THEN
        RAISE EXCEPTION 'La tasa BCV debe ser un valor positivo mayor a 0.';
    END IF;

    SELECT value, (value->>'rate')::numeric INTO v_old_val, v_old_rate
    FROM public.ubii_system_settings
    WHERE key = 'bcv_rate';

    v_new_val := jsonb_build_object(
        'rate', p_rate,
        'currency', 'VES/USD',
        'last_sync', NOW()
    );

    UPDATE public.ubii_system_settings
    SET value = v_new_val,
        updated_at = NOW(),
        updated_by = p_admin_id
    WHERE key = 'bcv_rate';

    -- Audit log
    PERFORM public.log_ubii_audit(
        'UPDATE_BCV_RATE',
        'finance',
        p_admin_id,
        NULL,
        'ubii_system_settings',
        NULL,
        v_old_val,
        v_new_val,
        jsonb_build_object('old_rate', v_old_rate, 'new_rate', p_rate)
    );

    RETURN jsonb_build_object(
        'success', true,
        'old_rate', v_old_rate,
        'new_rate', p_rate,
        'updated_at', NOW()
    );
END;
$$;


ALTER FUNCTION public.update_bcv_rate(p_rate numeric, p_admin_id uuid) OWNER TO postgres;

CREATE FUNCTION public.verify_ubii_otp(p_identifier character varying, p_code character varying) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_clean_id VARCHAR(120);
    v_clean_code VARCHAR(10);
    v_rec RECORD;
BEGIN
    IF p_identifier LIKE '%@%' THEN
        v_clean_id := LOWER(TRIM(p_identifier));
    ELSE
        v_clean_id := REGEXP_REPLACE(TRIM(p_identifier), '[^\d]', '', 'g');
    END IF;

    v_clean_code := TRIM(p_code);

    -- Find latest unverified code for this identifier
    SELECT * INTO v_rec
    FROM public.ubii_otp_verifications
    WHERE identifier = v_clean_id
      AND verified = FALSE
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'verified', false,
            'error', 'No hay un código de verificación activo para este canal. Solicita uno nuevo.'
        );
    END IF;

    -- Check if already exceeded attempts (>= 3)
    IF v_rec.attempts >= 3 THEN
        RETURN jsonb_build_object(
            'success', false,
            'verified', false,
            'error', 'Has excedido el número máximo de intentos permitidos (3). Solicita un nuevo código.'
        );
    END IF;

    -- Check expiration
    IF NOW() > v_rec.expires_at THEN
        RETURN jsonb_build_object(
            'success', false,
            'verified', false,
            'error', 'El código de seguridad ha expirado. Solicita un nuevo código.'
        );
    END IF;

    -- Validate code match
    IF v_rec.otp_code != v_clean_code THEN
        UPDATE public.ubii_otp_verifications
        SET attempts = attempts + 1
        WHERE id = v_rec.id;

        IF (v_rec.attempts + 1) >= 3 THEN
            RETURN jsonb_build_object(
                'success', false,
                'verified', false,
                'error', 'Has excedido el número máximo de intentos permitidos (3). Solicita un nuevo código.',
                'attemptsRemaining', 0
            );
        ELSE
            RETURN jsonb_build_object(
                'success', false,
                'verified', false,
                'error', 'Código de seguridad incorrecto. Te quedan ' || (2 - v_rec.attempts) || ' intento(s).',
                'attemptsRemaining', (2 - v_rec.attempts)
            );
        END IF;
    END IF;

    -- Mark as verified
    UPDATE public.ubii_otp_verifications
    SET verified = TRUE
    WHERE id = v_rec.id;

    RETURN jsonb_build_object(
        'success', true,
        'verified', true,
        'message', 'Identidad de canal verificada exitosamente.'
    );
END;
$$;


ALTER FUNCTION public.verify_ubii_otp(p_identifier character varying, p_code character varying) OWNER TO postgres;

SET default_tablespace = '';

SET default_table_access_method = heap;


-- ----------------------------------------------------------------------------
-- 6. Utilidades compartidas
--
-- `ubii_caller_id()` devuelve el UUID del usuario autenticado que invoca
-- una RPC. Lee `request.jwt.claims` (PostgREST v12+) y, como respaldo,
-- `request.jwt.claim.sub` (v11). Devuelve NULL cuando la llamada es
-- interna del backend (rol postgres / service_role).
--
-- `validate_ubii_kyc_image()` valida tamano y formato de las fotos de KYC
-- antes de que la RPC toque la base de datos.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.ubii_caller_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_claims TEXT;
    v_sub    TEXT;
BEGIN
    -- PostgREST v12+: el JWT completo viene como JSON.
    v_claims := current_setting('request.jwt.claims', TRUE);

    IF v_claims IS NOT NULL AND v_claims <> '' THEN
        BEGIN
            v_sub := v_claims::jsonb ->> 'sub';
        EXCEPTION WHEN OTHERS THEN
            v_sub := NULL;
        END;

        IF v_sub IS NOT NULL AND v_sub <> '' THEN
            BEGIN
                RETURN v_sub::uuid;
            EXCEPTION WHEN OTHERS THEN
                RETURN NULL;
            END;
        END IF;
    END IF;

    -- PostgREST v11 y anteriores: claim individual.
    v_sub := current_setting('request.jwt.claim.sub', TRUE);

    IF v_sub IS NOT NULL AND v_sub <> '' THEN
        BEGIN
            RETURN v_sub::uuid;
        EXCEPTION WHEN OTHERS THEN
            RETURN NULL;
        END;
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.ubii_caller_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ubii_caller_id() FROM anon;
GRANT EXECUTE ON FUNCTION public.ubii_caller_id() TO authenticated, service_role, postgres;

COMMENT ON FUNCTION public.ubii_caller_id() IS
    'UUID del usuario autenticado que invoca la RPC (NULL si es una llamada interna del backend). Compatible con PostgREST v12+ (request.jwt.claims) y v11 (request.jwt.claim.sub).';


-- ----------------------------------------------------------------------------
-- 7. Permisos
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.add_ubii_bank_account(p_profile_id uuid, p_bank_code character varying, p_bank_name character varying, p_account_number character varying, p_account_type character varying, p_phone character varying, p_cedula_type character varying, p_cedula_number character varying, p_is_default boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_ubii_bank_account(p_profile_id uuid, p_bank_code character varying, p_bank_name character varying, p_account_number character varying, p_account_type character varying, p_phone character varying, p_cedula_type character varying, p_cedula_number character varying, p_is_default boolean) TO service_role;

REVOKE ALL ON FUNCTION public.approve_ubii_kyc(p_profile_id uuid, p_notes text, p_reviewer_id uuid, p_risk_score integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.approve_ubii_kyc(p_profile_id uuid, p_notes text, p_reviewer_id uuid, p_risk_score integer) TO service_role;

REVOKE ALL ON FUNCTION public.approve_ubii_payment(p_payment_id uuid, p_reviewer_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.approve_ubii_payment(p_payment_id uuid, p_reviewer_id uuid) TO service_role;

GRANT ALL ON FUNCTION public.create_ubii_binance_order(p_profile_id uuid, p_order_type character varying, p_amount numeric, p_currency character varying, p_loan_id uuid, p_installment_id uuid, p_merchant_trade_no character varying, p_prepay_id character varying, p_qr_content text, p_qr_image_url text, p_checkout_url text) TO anon;
GRANT ALL ON FUNCTION public.create_ubii_binance_order(p_profile_id uuid, p_order_type character varying, p_amount numeric, p_currency character varying, p_loan_id uuid, p_installment_id uuid, p_merchant_trade_no character varying, p_prepay_id character varying, p_qr_content text, p_qr_image_url text, p_checkout_url text) TO authenticated;
GRANT ALL ON FUNCTION public.create_ubii_binance_order(p_profile_id uuid, p_order_type character varying, p_amount numeric, p_currency character varying, p_loan_id uuid, p_installment_id uuid, p_merchant_trade_no character varying, p_prepay_id character varying, p_qr_content text, p_qr_image_url text, p_checkout_url text) TO service_role;

REVOKE ALL ON FUNCTION public.create_ubii_notification(p_profile_id uuid, p_title character varying, p_body text, p_type character varying, p_metadata jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_ubii_notification(p_profile_id uuid, p_title character varying, p_body text, p_type character varying, p_metadata jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.create_ubii_payment_request(p_profile_id uuid, p_amount_usd numeric, p_concept text, p_expires_in_minutes integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_ubii_payment_request(p_profile_id uuid, p_amount_usd numeric, p_concept text, p_expires_in_minutes integer) TO service_role;

REVOKE ALL ON FUNCTION public.fulfill_ubii_payment_request(p_request_id uuid, p_payer_profile_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.fulfill_ubii_payment_request(p_request_id uuid, p_payer_profile_id uuid) TO service_role;

GRANT ALL ON FUNCTION public.get_ubii_notifications(p_profile_id uuid, p_limit integer, p_offset integer) TO anon;
GRANT ALL ON FUNCTION public.get_ubii_notifications(p_profile_id uuid, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.get_ubii_notifications(p_profile_id uuid, p_limit integer, p_offset integer) TO service_role;

GRANT ALL ON FUNCTION public.get_ubii_staff_portfolio(p_staff_id uuid) TO anon;
GRANT ALL ON FUNCTION public.get_ubii_staff_portfolio(p_staff_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_ubii_staff_portfolio(p_staff_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_ubii_user_data(p_auth_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_ubii_user_data(p_auth_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_ubii_user_data(p_auth_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.log_ubii_audit(p_action character varying, p_category character varying, p_performed_by uuid, p_target_profile_id uuid, p_entity_type character varying, p_entity_id uuid, p_old_values jsonb, p_new_values jsonb, p_metadata jsonb, p_ip_address character varying, p_user_agent text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.log_ubii_audit(p_action character varying, p_category character varying, p_performed_by uuid, p_target_profile_id uuid, p_entity_type character varying, p_entity_id uuid, p_old_values jsonb, p_new_values jsonb, p_metadata jsonb, p_ip_address character varying, p_user_agent text) TO service_role;

REVOKE ALL ON FUNCTION public.lookup_ubii_login(p_identifier character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.lookup_ubii_login(p_identifier character varying) TO service_role;

REVOKE ALL ON FUNCTION public.lookup_ubii_login_email(p_identifier character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.lookup_ubii_login_email(p_identifier character varying) TO anon;
GRANT ALL ON FUNCTION public.lookup_ubii_login_email(p_identifier character varying) TO authenticated;
GRANT ALL ON FUNCTION public.lookup_ubii_login_email(p_identifier character varying) TO service_role;

REVOKE ALL ON FUNCTION public.pay_ubii_installment(p_loan_id uuid, p_installment_id uuid, p_payment_method character varying, p_reference_number character varying, p_bank_origin character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pay_ubii_installment(p_loan_id uuid, p_installment_id uuid, p_payment_method character varying, p_reference_number character varying, p_bank_origin character varying) TO service_role;

GRANT ALL ON FUNCTION public.record_ubii_field_collection(p_payment_id uuid, p_staff_id uuid, p_amount numeric, p_method character varying, p_notes text, p_reference character varying) TO anon;
GRANT ALL ON FUNCTION public.record_ubii_field_collection(p_payment_id uuid, p_staff_id uuid, p_amount numeric, p_method character varying, p_notes text, p_reference character varying) TO authenticated;
GRANT ALL ON FUNCTION public.record_ubii_field_collection(p_payment_id uuid, p_staff_id uuid, p_amount numeric, p_method character varying, p_notes text, p_reference character varying) TO service_role;

REVOKE ALL ON FUNCTION public.register_ubii_user(p_auth_user_id uuid, p_cedula_type character varying, p_cedula_number character varying, p_first_name character varying, p_last_name character varying, p_phone character varying, p_email character varying, p_occupation character varying, p_monthly_income numeric, p_birth_date date, p_device_fingerprint character varying, p_ip_address character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.register_ubii_user(p_auth_user_id uuid, p_cedula_type character varying, p_cedula_number character varying, p_first_name character varying, p_last_name character varying, p_phone character varying, p_email character varying, p_occupation character varying, p_monthly_income numeric, p_birth_date date, p_device_fingerprint character varying, p_ip_address character varying) TO authenticated;
GRANT ALL ON FUNCTION public.register_ubii_user(p_auth_user_id uuid, p_cedula_type character varying, p_cedula_number character varying, p_first_name character varying, p_last_name character varying, p_phone character varying, p_email character varying, p_occupation character varying, p_monthly_income numeric, p_birth_date date, p_device_fingerprint character varying, p_ip_address character varying) TO service_role;

REVOKE ALL ON FUNCTION public.reject_ubii_kyc(p_profile_id uuid, p_reason text, p_reviewer_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reject_ubii_kyc(p_profile_id uuid, p_reason text, p_reviewer_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.report_ubii_payment(p_loan_id uuid, p_installment_id uuid, p_reference_number character varying, p_bank_origin character varying, p_amount numeric, p_payment_method character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.report_ubii_payment(p_loan_id uuid, p_installment_id uuid, p_reference_number character varying, p_bank_origin character varying, p_amount numeric, p_payment_method character varying) TO service_role;

REVOKE ALL ON FUNCTION public.request_ubii_loan(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_bank_account_id uuid, p_disbursement_method character varying, p_disbursement_bank character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_ubii_loan(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_bank_account_id uuid, p_disbursement_method character varying, p_disbursement_bank character varying) TO service_role;

REVOKE ALL ON FUNCTION public.request_ubii_loan(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_disbursement_method character varying, p_disbursement_bank character varying, p_disbursement_phone character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_ubii_loan(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_disbursement_method character varying, p_disbursement_bank character varying, p_disbursement_phone character varying) TO service_role;

GRANT ALL ON FUNCTION public.request_ubii_loan_staff(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_bank_account_id uuid, p_disbursement_method character varying, p_disbursement_bank character varying, p_staff_id uuid, p_assigned_by uuid, p_channel character varying, p_idempotency_key character varying) TO anon;
GRANT ALL ON FUNCTION public.request_ubii_loan_staff(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_bank_account_id uuid, p_disbursement_method character varying, p_disbursement_bank character varying, p_staff_id uuid, p_assigned_by uuid, p_channel character varying, p_idempotency_key character varying) TO authenticated;
GRANT ALL ON FUNCTION public.request_ubii_loan_staff(p_profile_id uuid, p_amount numeric, p_term_weeks integer, p_bank_account_id uuid, p_disbursement_method character varying, p_disbursement_bank character varying, p_staff_id uuid, p_assigned_by uuid, p_channel character varying, p_idempotency_key character varying) TO service_role;

GRANT ALL ON FUNCTION public.send_ubii_otp(p_identifier character varying) TO anon;
GRANT ALL ON FUNCTION public.send_ubii_otp(p_identifier character varying) TO authenticated;
GRANT ALL ON FUNCTION public.send_ubii_otp(p_identifier character varying) TO service_role;

REVOKE ALL ON FUNCTION public.submit_ubii_kyc(p_profile_id uuid, p_document_photo text, p_selfie_photo text, p_ip_address character varying, p_device_fingerprint character varying, p_cne_match boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_ubii_kyc(p_profile_id uuid, p_document_photo text, p_selfie_photo text, p_ip_address character varying, p_device_fingerprint character varying, p_cne_match boolean) TO authenticated;
GRANT ALL ON FUNCTION public.submit_ubii_kyc(p_profile_id uuid, p_document_photo text, p_selfie_photo text, p_ip_address character varying, p_device_fingerprint character varying, p_cne_match boolean) TO service_role;

REVOKE ALL ON FUNCTION public.transfer_ubii_balance(p_sender_profile_id uuid, p_recipient_identifier character varying, p_amount_usd numeric, p_note text, p_idempotency_key character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.transfer_ubii_balance(p_sender_profile_id uuid, p_recipient_identifier character varying, p_amount_usd numeric, p_note text, p_idempotency_key character varying) TO service_role;

GRANT ALL ON FUNCTION public.verify_ubii_otp(p_identifier character varying, p_code character varying) TO anon;
GRANT ALL ON FUNCTION public.verify_ubii_otp(p_identifier character varying, p_code character varying) TO authenticated;
GRANT ALL ON FUNCTION public.verify_ubii_otp(p_identifier character varying, p_code character varying) TO service_role;

GRANT ALL ON TABLE public.ubii_audit_logs TO authenticated;
GRANT ALL ON TABLE public.ubii_audit_logs TO service_role;

GRANT ALL ON TABLE public.ubii_bank_accounts TO authenticated;
GRANT ALL ON TABLE public.ubii_bank_accounts TO service_role;

GRANT ALL ON TABLE public.ubii_binance_orders TO authenticated;
GRANT ALL ON TABLE public.ubii_binance_orders TO service_role;

GRANT ALL ON TABLE public.ubii_branches TO authenticated;
GRANT ALL ON TABLE public.ubii_branches TO service_role;

GRANT ALL ON TABLE public.ubii_credit_lines TO authenticated;
GRANT ALL ON TABLE public.ubii_credit_lines TO service_role;

GRANT ALL ON TABLE public.ubii_installments TO authenticated;
GRANT ALL ON TABLE public.ubii_installments TO service_role;

GRANT ALL ON TABLE public.ubii_kyc_verifications TO service_role;

GRANT ALL ON TABLE public.ubii_loans TO authenticated;
GRANT ALL ON TABLE public.ubii_loans TO service_role;

GRANT ALL ON TABLE public.ubii_notifications TO authenticated;
GRANT ALL ON TABLE public.ubii_notifications TO service_role;

GRANT ALL ON TABLE public.ubii_otp_verifications TO service_role;

GRANT ALL ON TABLE public.ubii_payment_requests TO anon;
GRANT ALL ON TABLE public.ubii_payment_requests TO authenticated;
GRANT ALL ON TABLE public.ubii_payment_requests TO service_role;

GRANT ALL ON TABLE public.ubii_payments TO authenticated;
GRANT ALL ON TABLE public.ubii_payments TO service_role;

GRANT ALL ON TABLE public.ubii_profiles TO authenticated;
GRANT ALL ON TABLE public.ubii_profiles TO service_role;

GRANT ALL ON TABLE public.ubii_staff TO authenticated;
GRANT ALL ON TABLE public.ubii_staff TO service_role;

GRANT ALL ON TABLE public.ubii_staff_sessions TO anon;
GRANT ALL ON TABLE public.ubii_staff_sessions TO authenticated;
GRANT ALL ON TABLE public.ubii_staff_sessions TO service_role;

GRANT ALL ON TABLE public.ubii_system_settings TO anon;
GRANT ALL ON TABLE public.ubii_system_settings TO authenticated;
GRANT ALL ON TABLE public.ubii_system_settings TO service_role;

GRANT ALL ON TABLE public.ubii_transactions TO authenticated;
GRANT ALL ON TABLE public.ubii_transactions TO service_role;

GRANT ALL ON TABLE public.ubii_transfers TO anon;
GRANT ALL ON TABLE public.ubii_transfers TO authenticated;
GRANT ALL ON TABLE public.ubii_transfers TO service_role;

GRANT ALL ON TABLE public.v_ubii_staff_directory TO authenticated;
GRANT ALL ON TABLE public.v_ubii_staff_directory TO service_role;


-- ----------------------------------------------------------------------------
-- 8. Comentarios y claves foraneas hacia auth.users
-- ----------------------------------------------------------------------------

COMMENT ON TABLE public.ubii_branches IS 'Sucursales y agencias del prestamista Ubii.';

COMMENT ON COLUMN public.ubii_loans.staff_id IS 'Prestamista responsable de la cartera del credito.';

COMMENT ON COLUMN public.ubii_loans.disbursement_channel IS 'pago_movil | transferencia | efectivo_campo | binance_usdt';

COMMENT ON COLUMN public.ubii_payments.collected_by IS 'Personal que registro la cobranza.';

COMMENT ON COLUMN public.ubii_payments.collection_method IS 'pago_movil | transferencia | efectivo_campo | binance_usdt | zelle';

COMMENT ON TABLE public.ubii_staff IS 'Personal del prestamista Ubii. Contexto acotado independiente de ubii_profiles.';

COMMENT ON COLUMN public.ubii_staff.commission_rate IS 'Comision que el prestamista obtiene sobre el capital colocado (0.0000 a 1.0000).';

COMMENT ON VIEW public.v_ubii_staff_directory IS 'Directorio de personal: sin cedula, correo ni telefono. Solo para UI de la app.';


-- Las claves foraneas hacia `auth.users` se agregan aqui: `auth.users` solo
-- existe despues de que GoTrue ha arrancado y creado su esquema.
DO $$
BEGIN
    IF to_regclass('auth.users') IS NOT NULL THEN
        ALTER TABLE public.ubii_profiles
            DROP CONSTRAINT IF EXISTS ubii_profiles_auth_user_id_fkey;
        ALTER TABLE public.ubii_staff
            DROP CONSTRAINT IF EXISTS ubii_staff_auth_user_id_fkey;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
             WHERE conname = 'ubii_profiles_auth_user_id_fkey'
        ) THEN
            ALTER TABLE public.ubii_profiles
                ADD CONSTRAINT ubii_profiles_auth_user_id_fkey
                FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
             WHERE conname = 'ubii_staff_auth_user_id_fkey'
        ) THEN
            ALTER TABLE public.ubii_staff
                ADD CONSTRAINT ubii_staff_auth_user_id_fkey
                FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
        END IF;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 9. Defaults de permisos
--
-- `ALTER DEFAULT PRIVILEGES` cubre los objetos que se creen despues (por
-- ejemplo `ubii_lending_rules` en 011): sin esto, una tabla nueva nace
-- sin permisos para `authenticated` y `service_role` y el backend deja de
-- poder leerla.
-- ----------------------------------------------------------------------------

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;

COMMIT;
