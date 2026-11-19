-- ============================================================================
-- UBII LENDING - MIGRACION: PERMISOS DE LAS RPC DEL MODULO DE PERSONAL
-- Fecha: 2026-11-19
--
-- Hallazgo (mismo patron que KYC-02):
--   Las RPC del modulo de personal quedaron con EXECUTE para `anon` y
--   `authenticated`. Son SECURITY DEFINER (owner postgres, BYPASSRLS), asi
--   que la RLS de las tablas no las protege:
--
--     - record_ubii_field_collection  -> amortiza cuotas y mueve saldo
--     - request_ubii_loan_staff       -> crea creditos y descuenta cupo
--     - get_ubii_staff_portfolio       -> expone la cartera del personal
--
--   Con la clave anon (que es publica en el bundle del PWA) cualquiera
--   podia invocar la cobranza en campo sin ser personal.
--
-- Correccion: el unico que las invoca es el backend (service_role/postgres).
-- ============================================================================

BEGIN;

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
                 'record_ubii_field_collection',
                 'request_ubii_loan_staff',
                 'get_ubii_staff_portfolio'
           )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role, postgres', r.sig);
    END LOOP;
END $$;

COMMIT;
