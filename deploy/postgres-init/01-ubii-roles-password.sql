-- ============================================================================
-- UBII LENDING - PASSWORD DE LOS ROLES DE LA API (sandbox y produccion)
-- ----------------------------------------------------------------------------
-- Por que este archivo existe:
--
--   La imagen de Supabase crea los roles `authenticator`,
--   `supabase_auth_admin`, `anon` y `authenticated` SIN password
--   (`create user authenticator noinherit;`). El superusuario
--   `supabase_admin` si recibe POSTGRES_PASSWORD, pero los otros no.
--
--   El stack de produccion (y el sandbox) conectan:
--     - PostgREST  -> postgres://authenticator:<PASSWORD>@postgres/postgres
--     - GoTrue     -> postgres://supabase_auth_admin:<PASSWORD>@postgres/postgres
--
--   Sin password, ambos fallan con:
--     FATAL: password authentication failed for user "authenticator"
--   y el servicio entra en crash-loop.
--
--   Se asigna aqui de forma explicita e idempotente, en lugar de depender
--   de un paso interno de la imagen.
--
--   `\getenv` lee la variable de entorno del contenedor (psql 15+).
-- ============================================================================

\getenv ubii_db_password POSTGRES_PASSWORD

-- Si la variable no llego (por ejemplo, al ejecutar el archivo a mano),
-- se aborta: seguir con roles sin password solo produce crash-loops.
\if :{?ubii_db_password}
\else
    \echo 'ERROR: POSTGRES_PASSWORD no esta definida en el entorno.'
    \quit
\endif

ALTER ROLE authenticator      WITH LOGIN PASSWORD :'ubii_db_password';
ALTER ROLE supabase_auth_admin WITH LOGIN PASSWORD :'ubii_db_password';

-- El rol de realtime usa el superusuario, pero se le fija password para
-- que tambien sirva si se cambia la URL de conexion a un rol dedicado.
ALTER ROLE supabase_storage_admin WITH LOGIN PASSWORD :'ubii_db_password';

-- `anon` y `authenticated` son NOLOGIN a proposito: PostgREST cambia de rol
-- tras validar el JWT. Les password las sobran y solo ampliarian la
-- superficie de ataque.
ALTER ROLE anon          WITH NOLOGIN;
ALTER ROLE authenticated WITH NOLOGIN;
