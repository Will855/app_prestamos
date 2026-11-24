#!/usr/bin/env bash
# ============================================================================
# UBII LENDING - RUNNER DE MIGRACIONES
# ----------------------------------------------------------------------------
# Aplica las migraciones de `backend/scripts/migrations/` en orden y registra
# cada una en `public.ubii_schema_migrations` para no volver a aplicarla.
#
# Que resuelve:
#   Antes, `deploy.sh migrate` aplicaba DOS ficheros con una lista fija:
#       migration_staff_module.sql
#       migration_security_final.sql
#   Las otras nueve migraciones nunca se aplicaban, y el orden era
#   indiferente. Como ocho RPCs de Ubii estaban definidas en mas de una
#   migracion, el resultado dependia del azar: `submit_ubii_kyc` perdia la
#   validacion de imagenes, `approve_ubii_payment` perdia el soporte de
#   pagos parciales, y `record_ubii_field_collection` quedaba con dos
#   firmas identicas que PostgREST no podia desambiguar.
#
# Como funciona:
#   1. Crea `public.ubii_schema_migrations` si no existe.
#   2. Lista los ficheros `NNN_*.sql` de forma lexicografica (el prefijo
#      numerico define el orden de aplicacion).
#   3. Para cada uno: si su version no esta registrada, la aplica dentro
#      de su propia transaccion y registra version + checksum.
#   4. Si ya esta registrada, la salta.
#
# Es idempotente: correrlo tres veces seguidas no cambia nada.
#
# Uso:
#   ./migrate.sh                       # aplica todo lo pendiente
#   ./migrate.sh --status              # solo muestra el estado
#   ./migrate.sh --dry-run             # muestra que aplicaria
#   ./migrate.sh --until VERSION       # aplica solo hasta esa version
#   ./migrate.sh --force VERSION       # reaplica una version concreta
#
# Por que existe `--until`:
#   En una instalacion limpia, el orden correcto es:
#       1. aplicar 000_base_schema
#       2. cargar los datos (auth_users.sql + ubii_data.sql)
#       3. aplicar 001..012
#   Los datos son del esquema ANTERIOR a las migraciones (por ejemplo,
#   ubii_installments no tiene la columna amount_due, que crea la 009 con
#   NOT NULL y un backfill). Si las migraciones se aplicaran antes, el COPY
#   de los datos fallaria con "null value in column amount_due".
#
#   Ejemplo:
#       ./migrate.sh --until 000_base_schema
#       psql -f auth_users.sql
#       psql -f ubii_data.sql
#       ./migrate.sh
#
# Variables de entorno:
#   DATABASE_URL   URL de Postgres (tiene prioridad sobre las demas)
#   PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD
#   MIGRATIONS_DIR directorio con los .sql (por defecto, junto a este script)
#   PSQL           binario de psql (por defecto, `psql`)
#
# Codigo de salida:
#   0  todo aplicado (o nada pendiente)
#   1  fallo al aplicar una migracion
#   2  uso incorrecto
# ============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -z "${MIGRATIONS_DIR:-}" ]; then
    if [ -d "$SCRIPT_DIR/migrations" ]; then
        MIGRATIONS_DIR="$SCRIPT_DIR/migrations"
    else
        MIGRATIONS_DIR="$SCRIPT_DIR"
    fi
fi
PSQL="${PSQL:-psql}"

DRY_RUN=0
STATUS_ONLY=0
FORCE_VERSION=""
UNTIL_VERSION=""

while [ $# -gt 0 ]; do
    case "$1" in
        --status)    STATUS_ONLY=1; shift ;;
        --dry-run)   DRY_RUN=1; shift ;;
        --until)     UNTIL_VERSION="${2:?--until requiere el numero de version}"; shift 2 ;;
        --force)     FORCE_VERSION="${2:?--force requiere el numero de version}"; shift 2 ;;
        -h|--help)   sed -n '2,60p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "Opcion desconocida: $1" >&2; exit 2 ;;
    esac
done

# ---------------------------------------------------------------------------
# Conexion
# ---------------------------------------------------------------------------
if ! command -v "$PSQL" >/dev/null 2>&1; then
    echo "ERROR: no se encontro '$PSQL' en el PATH." >&2
    echo "       Instalalo o define PSQL=/ruta/a/psql" >&2
    exit 1
fi

PSQL_ARGS=(--no-psqlrc --set=ON_ERROR_STOP=1 --quiet)
if [ -n "${DATABASE_URL:-}" ]; then
    PSQL_ARGS+=("$DATABASE_URL")
else
    PSQL_ARGS+=(--dbname="${PGDATABASE:-postgres}")
    [ -n "${PGHOST:-}" ]   && PSQL_ARGS+=(--host="$PGHOST")
    [ -n "${PGPORT:-}" ]   && PSQL_ARGS+=(--port="$PGPORT")
    [ -n "${PGUSER:-}" ]   && PSQL_ARGS+=(--username="$PGUSER")
    [ -n "${PGPASSWORD:-}" ] && export PGPASSWORD
fi

psql_q() { "$PSQL" "${PSQL_ARGS[@]}" --tuples-only --no-align --command "$1"; }

# ---------------------------------------------------------------------------
# Usuario superusuario
# ---------------------------------------------------------------------------
# La imagen oficial de Supabase usa `supabase_admin` como superusuario y NO
# crea el rol `postgres`. Un Postgres vanilla si lo crea. Se detectan los dos
# y se recuerda el que funciona.
#
# Si viene DATABASE_URL, la deteccion se hace sobre esa conexion: psql prioriza
# el --dbname de la linea de ordenes sobre la variable de entorno.
if [ -z "${PGUSER:-}" ]; then
    detected=""
    if [ -n "${DATABASE_URL:-}" ]; then
        # La URL ya fija usuario y base: basta con comprobar que responde.
        if "$PSQL" "${PSQL_ARGS[@]}" --command "SELECT 1" >/dev/null 2>&1; then
            detected="(desde DATABASE_URL)"
        fi
    else
        for candidate in supabase_admin postgres; do
            if "$PSQL" --no-psqlrc --dbname="${PGDATABASE:-postgres}" \
                    --username="$candidate" --command "SELECT 1" >/dev/null 2>&1
            then
                export PGUSER="$candidate"
                detected="$candidate"
                break
            fi
        done
    fi

    if [ -z "$detected" ]; then
        echo "ERROR: no se pudo conectar con ningun superusuario." >&2
        echo "       Probados: supabase_admin, postgres" >&2
        exit 1
    fi
    echo ">> Conexion: $detected"
fi

# ---------------------------------------------------------------------------
# Tabla de control
# ---------------------------------------------------------------------------
psql_q "
CREATE TABLE IF NOT EXISTS public.ubii_schema_migrations (
    version    VARCHAR(120) PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    checksum   VARCHAR(64)
);
" >/dev/null

applied_versions() {
    psql_q "SELECT version FROM public.ubii_schema_migrations ORDER BY version;"
}

checksum_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d' ' -f1
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" | cut -d' ' -f1
    else
        # Sin sha256 disponible: se usa un checksum aproximado pero estable.
        cksum "$1" | awk '{print $1 "-" $2}'
    fi
}

# ---------------------------------------------------------------------------
# --status
# ---------------------------------------------------------------------------
if [ "$STATUS_ONLY" -eq 1 ]; then
    echo ">> Estado de las migraciones de Ubii"
    echo "   directorio: $MIGRATIONS_DIR"
    echo
    printf "   %-42s %-10s %s\n" "VERSION" "ESTADO" "APLICADA"
    printf "   %-42s %-10s %s\n" "------------------------------------------" "----------" "---------"
    for f in "$MIGRATIONS_DIR"/[0-9][0-9][0-9]_*.sql; do
        [ -e "$f" ] || continue
        v="$(basename "$f" .sql)"
        row="$(psql_q "SELECT applied_at FROM public.ubii_schema_migrations WHERE version = '$v';")"
        if [ -n "$row" ]; then
            printf "   %-42s %-10s %s\n" "$v" "aplicada" "$row"
        else
            printf "   %-42s %-10s %s\n" "$v" "PENDIENTE" "-"
        fi
    done
    echo
    total_applied="$(psql_q 'SELECT count(*) FROM public.ubii_schema_migrations;')"
    echo "   total registradas: ${total_applied:-0}"
    exit 0
fi

# ---------------------------------------------------------------------------
# Aplicacion
# ---------------------------------------------------------------------------
if [ ! -d "$MIGRATIONS_DIR" ]; then
    echo "ERROR: no existe el directorio de migraciones: $MIGRATIONS_DIR" >&2
    exit 1
fi

# El glob no debe fallar si no hay ficheros (set -e + nullglob).
shopt -s nullglob
files=("$MIGRATIONS_DIR"/[0-9][0-9][0-9]_*.sql)
shopt -u nullglob

if [ ${#files[@]} -eq 0 ]; then
    echo "ERROR: no hay migraciones en $MIGRATIONS_DIR" >&2
    exit 1
fi

# El orden de aplicacion es el orden lexicografico del nombre: el prefijo
# numerico lo define. Los ficheros se ordenan explicitamente para no
# depender del idioma del sistema.
mapfile -t files < <(printf '%s\n' "${files[@]}" | LC_ALL=C sort)

echo ">> Migraciones de Ubii"
echo "   directorio: $MIGRATIONS_DIR"
echo "   ficheros:   ${#files[@]}"
echo

pending=0
applied_now=0
skipped=0

for f in "${files[@]}"; do
    version="$(basename "$f" .sql)"
    sum="$(checksum_of "$f")"

    v_num="${version%%_*}"

    if [ -n "$FORCE_VERSION" ]; then
        if [[ "$FORCE_VERSION" =~ ^[0-9]+$ ]]; then
            if [ "$((10#$v_num))" -ne "$((10#$FORCE_VERSION))" ]; then
                continue
            fi
        elif [ "$version" != "$FORCE_VERSION" ]; then
            continue
        fi
    fi

    # `--until` corta el recorrido: solo se aplican las versiones que
    # ordenan antes o igual que la indicada.
    if [ -n "$UNTIL_VERSION" ]; then
        if [[ "$UNTIL_VERSION" =~ ^[0-9]+$ ]]; then
            if [ "$((10#$v_num))" -gt "$((10#$UNTIL_VERSION))" ]; then
                break
            fi
        elif [ "$version" \> "$UNTIL_VERSION" ]; then
            break
        fi
    fi

    if [ -n "$FORCE_VERSION" ]; then
        echo "   -> $version (forzada: se reaplica)"
    else
        already="$(psql_q "SELECT 1 FROM public.ubii_schema_migrations WHERE version = '$version';")"
        if [ -n "$already" ]; then
            echo "   -- $version (ya aplicada)"
            skipped=$((skipped + 1))
            continue
        fi
        pending=$((pending + 1))
        echo "   -> $version"
    fi

    if [ "$DRY_RUN" -eq 1 ]; then
        continue
    fi

    # Cada migracion en su propia transaccion. Los ficheros ya traen
    # BEGIN/COMMIT: se quitan para que el control de transaccion lo lleve
    # el runner y una migracion fallida no deje un estado parcial.
    tmp="$(mktemp)"
    sed -e '/^[[:space:]]*BEGIN;[[:space:]]*$/d' \
        -e '/^[[:space:]]*COMMIT;[[:space:]]*$/d' "$f" > "$tmp"

    # --single-transaction: o se aplica la migracion entera o no se aplica
    # nada. Sin esto, un fallo a mitad dejaria el esquema a medias.
    if ! "$PSQL" "${PSQL_ARGS[@]}" --single-transaction --file "$tmp" >/dev/null; then
        echo "   ERROR: fallo al aplicar $version" >&2
        rm -f "$tmp"
        exit 1
    fi
    rm -f "$tmp"

    psql_q "
    INSERT INTO public.ubii_schema_migrations (version, checksum)
    VALUES ('$version', '$sum')
    ON CONFLICT (version) DO UPDATE
        SET applied_at = NOW(), checksum = EXCLUDED.checksum;
    " >/dev/null

    applied_now=$((applied_now + 1))
done

echo
if [ "$DRY_RUN" -eq 1 ]; then
    echo ">> Modo simulacion: se habrian aplicado $pending migracion(es)."
    exit 0
fi

echo ">> Aplicadas ahora: $applied_now | ya estaban: $skipped | pendientes: 0"
echo ">> Migraciones registradas en public.ubii_schema_migrations:"
psql_q "
SELECT '   ' || version || '  ->  ' || applied_at
  FROM public.ubii_schema_migrations ORDER BY version;
"
echo ">> Listo."
