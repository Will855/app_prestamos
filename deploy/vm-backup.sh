#!/usr/bin/env bash
# ============================================================================
# UBII LENDING - BACKUP DE LA BASE EN LA VM
# ----------------------------------------------------------------------------
# Se ejecuta DENTRO del contenedor de Postgres. Genera un dump del esquema y
# otro de los datos, y los deja en el host en ~/ubii/dumps/.
#
# Uso: bash vm-backup.sh [etiqueta]
# ============================================================================
set -uo pipefail

export PGHOST="${PGHOST:-localhost}"
export PGPORT="${PGPORT:-5432}"
export PGDATABASE="${PGDATABASE:-postgres}"

# La imagen de Supabase usa `supabase_admin` y NO crea el rol `postgres`.
if [ -z "${PGUSER:-}" ]; then
    for candidato in supabase_admin postgres; do
        if psql -U "$candidato" -c 'SELECT 1' >/dev/null 2>&1; then
            export PGUSER="$candidato"
            break
        fi
    done
fi
if [ -z "${PGUSER:-}" ]; then
    echo "ERROR: no se pudo conectar con ningun superusuario." >&2
    exit 1
fi

etiqueta="${1:-$(date +%Y%m%d-%H%M%S)}"
destino="/tmp/dumps-backup"

mkdir -p "$destino"

echo ">> Volcando esquema (superusuario: $PGUSER)..."
pg_dump -U "$PGUSER" -d "$PGDATABASE" --schema-only > "$destino/backup-schema-$etiqueta.sql" 2>/tmp/dump-schema.err || {
    echo "ERROR en el dump de esquema:" >&2; cat /tmp/dump-schema.err >&2; exit 1; }

echo ">> Volcando datos..."
pg_dump -U "$PGUSER" -d "$PGDATABASE" --data-only > "$destino/backup-data-$etiqueta.sql" 2>/tmp/dump-data.err || {
    echo "ERROR en el dump de datos:" >&2; cat /tmp/dump-data.err >&2; exit 1; }

echo "   esquema: $(wc -c < "$destino/backup-schema-$etiqueta.sql") bytes"
echo "   datos  : $(wc -c < "$destino/backup-data-$etiqueta.sql") bytes"

# Se compactan con gzip: los dumps sin comprimir ocupan mucho.
gzip -f "$destino/backup-schema-$etiqueta.sql" "$destino/backup-data-$etiqueta.sql"

echo ">> Listo: /tmp/dumps-backup/backup-*-$etiqueta.sql.gz"
ls -la "$destino"
