#!/usr/bin/env bash
# =============================================================================
# UBII LENDING - DESPLIEGUE DEL STACK DE SANDBOX EN LA VM (instabox)
# =============================================================================
# Uso:  ./deploy/deploy.sh <comando>
#
#   bootstrap    Prepara la VM: .env con secretos aleatorios (modo 600)
#   db           Levanta Postgres y CREA LA BASE CON LAS MIGRACIONES
#   up           Levanta todo el stack (build de backend y PWA)
#   down         Para el stack (conserva los volumenes)
#   logs         Sigue los logs de un servicio
#   status       Estado de los contenedores
#   migrate      Aplica las migraciones SQL pendientes
#   seed-demo    Crea los usuarios de prueba (ver deploy/seed-demo-users.mjs)
#   verify       Pruebas de humo end-to-end
#
# La base de datos NUNCA se restaura desde un dump: se crea con las
# migraciones de backend/scripts/migrations (000..023) mediante el servicio
# `init` del compose. Asi la VM no arrastra datos de ningun otro entorno.
#
# Todo se configura por entorno:
#   VM_HOST            usuario@host de la VM
#   VM_PORT            puerto SSH
#   REMOTE_DIR         directorio del repo en la VM
#   COMPOSE_FILE       compose a usar (relativo al repo)
#   ENV_FILE           fichero de entorno del compose
#   APP_PUBLIC_URL     URL publica de la PWA
#   SUPABASE_PUBLIC_URL URL publica de Supabase (mismo origen que la PWA)
#   CREDENTIALS_FILE   (solo seed-demo) fichero de credenciales en la VM
# =============================================================================
set -euo pipefail

VM_HOST="${VM_HOST:-ibssh_a5bohzexbmsskcmbqrfpkrgvea@ssh.instabox.sh}"
VM_PORT="${VM_PORT:-2222}"
REMOTE_DIR="${REMOTE_DIR:-~/app_prestamos}"

COMPOSE_FILE="${COMPOSE_FILE:-deploy/docker-compose.sandbox.yml}"
ENV_FILE="${ENV_FILE:-deploy/.env}"
SEED_FILE="${SEED_FILE:-deploy/seed-demo-users.mjs}"

APP_PUBLIC_URL="${APP_PUBLIC_URL:-}"
SUPABASE_PUBLIC_URL="${SUPABASE_PUBLIC_URL:-${APP_PUBLIC_URL}}"

# Fichero (en el home de la VM) donde `seed-demo` deja las credenciales.
CREDENTIALS_FILE="${CREDENTIALS_FILE:-demo-users.json}"

SSH_OPTS=(-p "$VM_PORT" -o BatchMode=yes -o StrictHostKeyChecking=no)

ssh_vm() {
  ssh "${SSH_OPTS[@]}" "$VM_HOST" "$@"
}

# Comando remoto con el compose listo. Se ejecuta desde REMOTE_DIR.
compose_vm() {
  ssh_vm "cd $REMOTE_DIR && docker compose -f $COMPOSE_FILE --env-file $ENV_FILE $*"
}

cmd="${1:-help}"
shift || true

case "$cmd" in
  # --------------------------------------------------------------------
  # Prepara la VM: comprueba el repo y genera el .env con secretos aleatorios.
  #
  # El .env se genera EN LA VM (si tiene Node): asi, si ya existe, el
  # generador RECICLA los secretos (password de Postgres, secret de JWT) y
  # la base de datos sigue viva. Generarlo aqui y subirlo por scp los
  # rotaria y dejaria la base inutilizable.
  # --------------------------------------------------------------------
  bootstrap)
    if [ -z "$APP_PUBLIC_URL" ]; then
      echo "ERROR: define APP_PUBLIC_URL (mismo origen que la PWA)." >&2
      exit 2
    fi
    echo ">> Comprobando el repo en la VM..."
    ssh_vm "test -d $REMOTE_DIR/.git && echo '   repo OK: $REMOTE_DIR'"

    if ssh_vm "command -v node >/dev/null 2>&1"; then
      echo ">> Generando el .env en la VM (secretos reciclados si ya habia .env)..."
      ssh_vm "cd $REMOTE_DIR && SB_APP_PUBLIC_URL='$APP_PUBLIC_URL' \
        SB_SUPABASE_PUBLIC_URL='$SUPABASE_PUBLIC_URL' \
        node deploy/generate-sandbox-env.mjs $ENV_FILE && chmod 600 $ENV_FILE && ls -l $ENV_FILE"
      echo ">> Si el .env ha cambiado, reconstruye los contenedores:  ./deploy.sh up"
    else
      echo ">> La VM no tiene Node: se genera el .env aqui y se sube (rota los secretos)."
      tmp_env="$(mktemp -t ubii-env-XXXXXX)"
      trap 'rm -f "$tmp_env"' EXIT
      chmod 600 "$tmp_env"
      SB_APP_PUBLIC_URL="$APP_PUBLIC_URL" \
      SB_SUPABASE_PUBLIC_URL="$SUPABASE_PUBLIC_URL" \
        node deploy/generate-sandbox-env.mjs "$tmp_env"
      scp "${SSH_OPTS[@]}" "$tmp_env" "$VM_HOST:ubii-deploy-env.tmp"
      ssh_vm "cd $REMOTE_DIR && mkdir -p \$(dirname $ENV_FILE) && \
        mv -f ~/ubii-deploy-env.tmp $ENV_FILE && chmod 600 $ENV_FILE && ls -l $ENV_FILE"
    fi
    ;;

  # --------------------------------------------------------------------
  # Crea la base de datos desde cero CON LAS MIGRACIONES (sin dumps).
  # --------------------------------------------------------------------
  db)
    echo ">> Levantando Postgres..."
    compose_vm "up -d --wait postgres"

    echo ">> Aplicando roles, permisos y migraciones (servicio init)..."
    # El servicio `init` es idempotente: se puede volver a ejecutar sin miedo.
    compose_vm "run --rm init"

    echo ">> Estado de las migraciones:"
    compose_vm "run --rm --entrypoint /bin/bash init -c 'bash /scripts/migrate.sh --status'"
    ;;

  # --------------------------------------------------------------------
  up)
    echo ">> Construyendo y levantando el stack completo..."
    compose_vm "up -d --build"
    compose_vm "ps"
    ;;

  # --------------------------------------------------------------------
  down)
    compose_vm "down"
    ;;

  # --------------------------------------------------------------------
  logs)
    service="${1:-backend}"
    compose_vm "logs -f --tail=100 '$service'"
    ;;

  # --------------------------------------------------------------------
  status)
    compose_vm "ps"
    ssh_vm "df -h / | tail -1"
    ;;

  # --------------------------------------------------------------------
  migrate)
    echo ">> Aplicando migraciones..."
    compose_vm "run --rm --entrypoint /bin/bash init -c 'bash /scripts/migrate.sh'"
    ;;

  # --------------------------------------------------------------------
  migrate-status)
    compose_vm "run --rm --entrypoint /bin/bash init -c 'bash /scripts/migrate.sh --status'"
    ;;

  # --------------------------------------------------------------------
  # Crea usuarios de prueba. Sin argumentos: los dos usuarios de demo
  # (prestataria + personal). Con argumentos: un usuario extra.
  #   ./deploy.sh seed-demo --rol staff --nombre "Ana Prueba" \
  #        --email ana@ubii.local --cedula V-80000001 --rol-app analyst
  # Las credenciales se guardan en $CREDENTIALS_FILE (home de la VM, 600).
  # --------------------------------------------------------------------
  seed-demo)
    echo ">> Subiendo el script de seed al contenedor backend..."
    compose_vm "cp $SEED_FILE backend:/app/seed-demo-users.mjs"

    # Los argumentos se citan uno a uno para que los nombres con espacios
    # lleguen enteros al script de seed.
    seed_args=""
    for a in "$@"; do
      seed_args+=" $(printf '%q' "$a")"
    done

    echo ">> Creando usuarios de prueba..."
    # umask 077 + redireccion: el fichero de credenciales nace en 600.
    # El JSON (stdout) va al fichero; el resumen legible va a stderr (consola).
    # Se ANADE (>>) para no perder las credenciales de invocaciones previas.
    ssh_vm "cd $REMOTE_DIR && umask 077 && docker compose -f $COMPOSE_FILE --env-file $ENV_FILE \
      exec -T backend node /app/seed-demo-users.mjs$seed_args >> ~/$CREDENTIALS_FILE"
    ssh_vm "chmod 600 ~/$CREDENTIALS_FILE && ls -l ~/$CREDENTIALS_FILE"
    ;;

  # --------------------------------------------------------------------
  verify)
    echo "== Pruebas de humo =="
    compose_vm "ps --format '{{.Service}}: {{.Status}}'"
    echo "-- PWA (http://127.0.0.1:8081) --"
    ssh_vm "curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8081"
    echo "-- Backend (http://127.0.0.1:4000/health) --"
    ssh_vm "curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/health"
    echo "-- GoTrue (http://127.0.0.1:5435/health) --"
    ssh_vm "curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5435/health"
    ;;

  *)
    sed -n '2,40p' "$0"
    ;;
esac
