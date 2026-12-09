#!/usr/bin/env bash
# =============================================================================
# UBII LENDING - INICIALIZACION DEL SANDBOX (servicio `init`)
# =============================================================================
# Se ejecuta UNA vez, cuando Postgres ya esta healthy y antes de que arranquen
# GoTrue, PostgREST, Storage, Realtime, el backend y la PWA.
#
# Orden (importante):
#   1. Password de los roles de la API. La imagen de Supabase crea
#      `authenticator`, `supabase_auth_admin` y `supabase_storage_admin` SIN
#      password: sin esto, PostgREST/GoTrue/Storage entran en crash-loop con
#      "password authentication failed for user".
#   2. Permisos del esquema public (mismo fichero que aplica produccion).
#   3. Migraciones de backend/scripts/migrations, en orden y de forma
#      idempotente (el runner las registra en public.ubii_schema_migrations).
#
# Todo es idempotente: volver a levantar el stack no cambia nada.
# =============================================================================
set -euo pipefail

PSQL="psql --no-psqlrc -v ON_ERROR_STOP=1 --username ${PGUSER:-supabase_admin} --dbname ${PGDATABASE:-postgres}"

echo ">> [init] 1/3 Password de los roles de la API (authenticator, supabase_auth_admin, ...)"
# \getenv lee POSTGRES_PASSWORD del entorno del contenedor.
$PSQL --file /init/01-ubii-roles-password.sql

echo ">> [init] 2/3 Permisos del esquema public"
# Sin ON_ERROR_STOP en este fichero: en una base limpia todavia no existe
# public.get_bcv_rate() y el GRANT correspondiente falla. Es el mismo
# comportamiento que en produccion (deploy.sh lo ejecuta asi).
psql --no-psqlrc --username ${PGUSER:-supabase_admin} --dbname ${PGDATABASE:-postgres} \
  --file /init/00-ubii-permissions.sql

echo ">> [init] 3/3 Migraciones de Ubii"
bash /scripts/migrate.sh

echo ">> [init] Listo. Tablas en public.ubii_schema_migrations:"
$PSQL --tuples-only --no-align --command \
  "SELECT count(*) || ' migraciones aplicadas' FROM public.ubii_schema_migrations;"

echo ">> [init] OK"
