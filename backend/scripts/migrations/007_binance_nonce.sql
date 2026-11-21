-- ============================================================================
-- UBII LENDING - MIGRACION: ANTI-REPLAY DE NONCE EN EL WEBHOOK DE BINANCE
-- Fecha: 2026-11-20
--
-- Hallazgo (A9):
--
--   El webhook de Binance Pay validaba la firma HMAC-SHA512 y una ventana
--   anti-replay de 5 minutos sobre el timestamp, pero NO registraba la
--   nonce. Un payload firmado puede reenvizarse dentro de esa ventana y el
--   sistema lo acepta de nuevo.
--
--   La idempotencia por `merchant_trade_no` mitiga el caso comun (la misma
--   orden no se liquida dos veces), pero no cubre:
--     - El replay de un webhook de DEPOSITO contra una orden nueva.
--     - El replay del webhook tras un rollback/restauracion de la base.
--
-- Correccion:
--   La nonce se registra en una tabla con clave primaria. La atomicidad la
--   garantiza la PK: dos peticiones concurrentes con la misma nonce, solo
--   una inserta; la otra recibe violation de clave y se rechaza con 401.
--
--   La limpieza de nonces viejas se hace por antiguedad (la ventana de
--   aceptacion es de 5 minutos, se conservan 10 por margen).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabla de nonces vistas
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ubii_binance_nonces (
    nonce       VARCHAR(128) PRIMARY KEY,
    merchant_trade_no VARCHAR(64),
    seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ubii_binance_nonces_seen
    ON public.ubii_binance_nonces(seen_at);

COMMENT ON TABLE public.ubii_binance_nonces IS
    'Nonces ya vistas del webhook de Binance Pay. Impide el replay de un payload firmado dentro de la ventana anti-replay.';

-- ----------------------------------------------------------------------------
-- 2. RPC: registrar la nonce de forma atomica
--
--    Devuelve TRUE si la nonce es nueva (se acepta el webhook) y FALSE si
--    ya se habia visto (replay -> rechazar).
--
--    La atomicidad la da la clave primaria: dos peticiones concurrentes
--    con la misma nonce compiten por el mismo indice y solo una inserta.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.register_ubii_binance_nonce(
    p_nonce VARCHAR,
    p_merchant_trade_no VARCHAR DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_inserted BOOLEAN := FALSE;
BEGIN
    IF p_nonce IS NULL OR TRIM(p_nonce) = '' THEN
        RETURN FALSE;
    END IF;

    BEGIN
        INSERT INTO public.ubii_binance_nonces (nonce, merchant_trade_no, seen_at)
        VALUES (TRIM(p_nonce), p_merchant_trade_no, NOW())
        ON CONFLICT (nonce) DO NOTHING;

        GET DIAGNOSTICS v_inserted = ROW_COUNT;
    EXCEPTION WHEN unique_violation THEN
        -- Race condition: otra peticion inserto la misma nonce primero.
        v_inserted := FALSE;
    END;

    RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.register_ubii_binance_nonce(VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_ubii_binance_nonce(VARCHAR, VARCHAR) FROM anon;
GRANT EXECUTE ON FUNCTION public.register_ubii_binance_nonce(VARCHAR, VARCHAR) TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 3. RPC: limpiar las nonces que ya no pueden ser replayadas
--
--    La ventana de aceptacion es de 5 minutos; se conservan 10 por margen.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cleanup_ubii_binance_nonces()
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    DELETE FROM public.ubii_binance_nonces
     WHERE seen_at < NOW() - INTERVAL '10 minutes';

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_ubii_binance_nonces() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cleanup_ubii_binance_nonces() FROM anon;
GRANT EXECUTE ON FUNCTION public.cleanup_ubii_binance_nonces() TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 4. Indice unico de referencia bancaria (A9 parcial)
--
--    El indice `idx_unique_payment_ref` actual es sobre
--    (bank_origin, reference_number). Un atacante que cambiara el banco
--    de origen esquivaba la unicidad. Se anade un indice sobre la
--    referencia sola, para que el mismo comprobante no pueda registrarse
--    dos veces sea cual sea el banco declarado.
--
--    Las filas historicas con referencias repetidas se limpian antes: se
--    conserva la mas antigua y se descartan las demas (quedan en
--    'rejected', que es un estado valido del dominio).
-- ----------------------------------------------------------------------------

DO $$
DECLARE
    v_dupes RECORD;
BEGIN
    FOR v_dupes IN
        SELECT reference_number
          FROM public.ubii_payments
         GROUP BY reference_number
        HAVING COUNT(*) > 1
    LOOP
        UPDATE public.ubii_payments
           SET status = 'rejected',
               updated_at = NOW()
         WHERE reference_number = v_dupes.reference_number
           AND id <> (
               SELECT MIN(id) FROM public.ubii_payments
                WHERE reference_number = v_dupes.reference_number
           );
    END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ubii_payments_reference_unique
    ON public.ubii_payments(reference_number);

-- ----------------------------------------------------------------------------
-- 5. Permisos: la tabla no es accesible desde el navegador
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_binance_nonces ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ubii_binance_nonces FROM anon;
REVOKE ALL ON public.ubii_binance_nonces FROM authenticated;

COMMIT;
