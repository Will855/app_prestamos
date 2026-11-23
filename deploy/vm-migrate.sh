#!/usr/bin/env bash
# ============================================================================
# UBII LENDING - APLICAR LAS MIGRACIONES EN LA VM
# ----------------------------------------------------------------------------
# Se ejecuta DENTRO del contenedor de Postgres. Encuentra el superusuario
# y lanza el runner.
#
# Uso: bash vm-migrate.sh [--until VERSION] [--status] [--force VERSION]
# ============================================================================
set -uo pipefail

export PGHOST="${PGHOST:-localhost}"
export PGPORT="${PGPORT:-5432}"
export PGDATABASE="${PGDATABASE:-postgres}"
export MIGRATIONS_DIR="${MIGRATIONS_DIR:-/tmp/migrations}"

if [ -z "${PGUSER:-}" ]; then
    for candidato in supabase_admin postgres; do
        if psql -U "$candidato" -c 'SELECT 1' >/dev/null 2>&1; then
            export PGUSER="$candidato"
            break
        fi
    done
fi
if [ -z "${PGUSER:-}" ]; then
    echo "ERROR: no se pudo conectar con ningun superusuario (supabase_admin, postgres)." >&2
    exit 1
fi

echo ">> Superusuario: $PGUSER | directorio: $MIGRATIONS_DIR"
bash "$MIGRATIONS_DIR/migrate.sh" "$@"
salida=$?

if [ "${1:-}" != "--status" ]; then
    echo
    echo ">> Estado final:"
    bash "$MIGRATIONS_DIR/migrate.sh" --status
fi
exit $salida
