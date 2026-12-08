-- =============================================================================
-- UBII LENDING - INICIALIZACION DE PERMISOS EN POSTGRES
-- =============================================================================
-- La imagen de Supabase ya crea los roles (anon, authenticated, service_role,
-- authenticator, supabase_admin, supabase_auth_admin) y los schemas (auth,
-- public, realtime, storage, extensions).
--
-- Este script solo ajusta lo que Ubii necesita:
--   1. Permisos del esquema public para los roles de la API.
--   2. Permisos de ejecucion en las funciones public (empieza denied).
--   3. El esquema auth: GoTrue necesita escribir ahi.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Permisos de uso sobre los schemas
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public     TO anon, authenticated, service_role, authenticator, postgres;
GRANT USAGE ON SCHEMA auth       TO postgres, service_role, supabase_auth_admin;
GRANT ALL   ON SCHEMA auth       TO supabase_auth_admin;
GRANT ALL   ON SCHEMA realtime   TO postgres, supabase_admin, service_role;
GRANT USAGE ON SCHEMA storage    TO anon, authenticated, service_role, authenticator, postgres;
GRANT ALL   ON SCHEMA storage    TO supabase_storage_admin, supabase_admin;
CREATE SCHEMA IF NOT EXISTS _realtime;
GRANT ALL   ON SCHEMA _realtime  TO postgres, supabase_admin, service_role;

-- ---------------------------------------------------------------------------
-- 2. Permisos por defecto de las tablas de public
--
--    Empezan en DENIED. Cada migracion de Ubii concede lo explicito a las
--    tablas que el navegador necesita (lo hace con GRANT ... TO authenticated)
--    y mantiene el resto cerrado. El backend entra como postgres, que es
--    superusuario y no necesita permisos.
-- ---------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO service_role, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Funciones: por defecto, solo el dueno puede ejecutarlas
--
--    Las migraciones de Ubii abren explicitamente lo que el navegador
--    necesita (por ejemplo lookup_ubii_login_email para anon).
-- ---------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 4. GoTrue necesita escribir en auth.users y auth.identities
-- ---------------------------------------------------------------------------
GRANT ALL ON ALL TABLES IN SCHEMA auth TO supabase_auth_admin;
GRANT ALL ON ALL SEQUENCES IN SCHEMA auth TO supabase_auth_admin;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA auth TO supabase_auth_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA auth
  GRANT ALL ON TABLES TO supabase_auth_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA auth
  GRANT ALL ON SEQUENCES TO supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- 5. Realtime necesita publicar en sus propias tablas
-- ---------------------------------------------------------------------------
GRANT ALL ON ALL TABLES IN SCHEMA realtime TO supabase_realtime_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA realtime
  GRANT ALL ON TABLES TO supabase_realtime_admin;

-- ---------------------------------------------------------------------------
-- 6. Permisos de PostgREST
--
--    PostgREST se conecta como `authenticator` y cambia de rol segun el JWT
--    que lleva la peticion (anon o authenticated). Por eso ambos roles
--    necesitan USAGE y SELECT sobre public.
-- ---------------------------------------------------------------------------
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- ---------------------------------------------------------------------------
-- 7. La funcion de cotizacion BCV la usa el backend y la UI
-- ---------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.get_bcv_rate() TO anon, authenticated, service_role;
