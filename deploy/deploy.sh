#!/usr/bin/env bash
# =============================================================================
# UBII LENDING - DESPLIEGUE EN LA VM (instabox-prestamos)
# =============================================================================
# Uso:  ./deploy.sh <comando>
#
#   bootstrap   Prepara la VM: directorios, .env, secrets, imagenes
#   db          Levanta Postgres y restaura schema + datos de Ubii
#   up          Levanta todo el stack (build de backend y PWA)
#   down        Para el stack (conserva los volumenes)
#   logs        Sigue los logs de un servicio
#   status      Estado de los contenedores
#   migrate     Aplica las migraciones SQL pendientes
#   seed-staff  Crea el primer prestamista (personal)
#   tunnel      Publica la app por HTTPS (cloudflared)
#   verify      Pruebas de humo end-to-end
#
# La VM se accede por:  ssh -p 2222 ibssh_pxtheztpgjlcesczs4wwuln3du@ssh.instabox.sh
# =============================================================================
set -euo pipefail

VM_HOST="${VM_HOST:-ibssh_pxtheztpgjlcesczs4wwuln3du@ssh.instabox.sh}"
VM_PORT="${VM_PORT:-2222}"
REMOTE_DIR="${REMOTE_DIR:-/data/home/user/ubii}"

ssh_vm() {
  ssh -p "$VM_PORT" -o BatchMode=yes -o StrictHostKeyChecking=no "$VM_HOST" "$@"
}

cmd="${1:-help}"
shift || true

case "$cmd" in
  # --------------------------------------------------------------------
  bootstrap)
    echo ">> Preparando la VM..."
    ssh_vm 'mkdir -p ~/ubii/{backend,pwa,dumps,migrations,postgres-init,bench}'
    ssh_vm 'cd ~/ubii && [ -f .env ] || cp .env.example .env 2>/dev/null || echo "REVISAR: falta .env"'
    echo ">> Descargando imagenes base (solo la primera vez, ~3 min)..."
    ssh_vm 'docker pull public.ecr.aws/supabase/postgres:17.6.1.143 \
                && docker pull public.ecr.aws/supabase/gotrue:v2.198.0 \
                && docker pull public.ecr.aws/supabase/postgrest:v14.14 \
                && docker pull public.ecr.aws/supabase/realtime:v2.34.53 \
                && docker pull public.ecr.aws/supabase/storage-api:v1.96.0 \
                && docker pull frappe/bench:latest \
                && docker pull mariadb:10.6 \
                && docker pull redis:alpine'
    echo ">> Bootstrap completado."
    ;;

  # --------------------------------------------------------------------
  db)
    echo ">> Sincronizando docker-compose y postgres-init con la VM..."
    scp -P "$VM_PORT" -o BatchMode=yes -o StrictHostKeyChecking=no deploy/docker-compose.prod.yml "$VM_HOST:~/ubii/docker-compose.yml"
    scp -P "$VM_PORT" -o BatchMode=yes -o StrictHostKeyChecking=no deploy/postgres-init/* "$VM_HOST:~/ubii/postgres-init/"
    echo ">> Levantando Postgres..."
    ssh_vm "cd ~/ubii && docker compose up -d postgres"
    echo ">> Esperando a que Postgres este listo..."
    ssh_vm "cd ~/ubii && until docker compose exec -T postgres pg_isready -U supabase_admin >/dev/null 2>&1; do sleep 2; done"

    echo ">> Aplicando permisos de Supabase (init)..."
    ssh_vm "cd ~/ubii && docker compose exec -T postgres psql -U supabase_admin -d postgres < postgres-init/00-ubii-permissions.sql" || \
      echo "   (si falla, el init ya se aplico en el primer arranque)"
    ssh_vm "cd ~/ubii && docker compose exec -T postgres psql -U supabase_admin -d postgres < postgres-init/01-ubii-roles-password.sql" || \
      echo "   (si falla, los passwords de roles ya se asignaron)"

    echo ">> Sincronizando migraciones del repo..."
    ssh_vm 'mkdir -p ~/ubii/migrations'
    tar -C backend/scripts -cf - migrate.sh -C migrations . \
      | ssh -p "$VM_PORT" -o BatchMode=yes -o StrictHostKeyChecking=no "$VM_HOST" \
          'cd ~/ubii && tar -C migrations -xf -'
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -c 'rm -rf /tmp/migrations && mkdir -p /tmp/migrations' && docker compose cp migrations/. postgres:/tmp/migrations/"

    # El orden importa:
    #   1. esquema base (000)
    #   2. datos (el dump es del esquema ANTERIOR a las migraciones: si se
    #      aplicaran las migraciones antes, el COPY de ubii_installments
    #      fallaria con "null value in column amount_due")
    #   3. migraciones 001..012
    echo ">> Aplicando el esquema base (000)..."
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -s" <<'REMOTE'
set -uo pipefail
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
export PGHOST=localhost PGPORT=5432 PGDATABASE=postgres
for u in supabase_admin postgres; do
    psql -U "$u" -c 'SELECT 1' >/dev/null 2>&1 && { export PGUSER="$u"; break; }
done
bash /tmp/migrations/migrate.sh --until 000_base_schema
REMOTE

    echo ">> Levantando GoTrue para aplicar migraciones de Auth..."
    ssh_vm "cd ~/ubii && docker compose up -d gotrue && sleep 6"

    echo ">> Restaurando usuarios de Auth..."
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -c 'rm -rf /tmp/dumps && mkdir -p /tmp/dumps' && docker compose cp dumps/. postgres:/tmp/dumps/"
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -s" <<'REMOTE'
set -uo pipefail
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
export PGHOST=localhost PGPORT=5432 PGDATABASE=postgres
for u in supabase_admin postgres; do
    psql -U "$u" -c 'SELECT 1' >/dev/null 2>&1 && { export PGUSER="$u"; break; }
done
psql -U "$PGUSER" -d postgres -q -v ON_ERROR_STOP=1 -f /tmp/dumps/auth_users.sql
REMOTE

    echo ">> Restaurando datos de Ubii..."
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -s" <<'REMOTE'
set -uo pipefail
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
export PGHOST=localhost PGPORT=5432 PGDATABASE=postgres
for u in supabase_admin postgres; do
    psql -U "$u" -c 'SELECT 1' >/dev/null 2>&1 && { export PGUSER="$u"; break; }
done
psql -U "$PGUSER" -d postgres -q -v ON_ERROR_STOP=1 -f /tmp/dumps/ubii_data.sql
REMOTE

    echo ">> Aplicando las migraciones 001..012..."
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -s" <<'REMOTE'
set -uo pipefail
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
export PGHOST=localhost PGPORT=5432 PGDATABASE=postgres
for u in supabase_admin postgres; do
    psql -U "$u" -c 'SELECT 1' >/dev/null 2>&1 && { export PGUSER="$u"; break; }
done
bash /tmp/migrations/migrate.sh
REMOTE

    echo ">> Base de datos restaurada."
    ;;

  # --------------------------------------------------------------------
  up)
    echo ">> Construyendo y levantando el stack completo..."
    ssh_vm "cd ~/ubii && docker compose up -d --build"
    echo ">> Esperando health checks..."
    ssh_vm "cd ~/ubii && sleep 30 && docker compose ps"
    ;;

  # --------------------------------------------------------------------
  down)
    ssh_vm "cd ~/ubii && docker compose down"
    ;;

  # --------------------------------------------------------------------
  logs)
    service="${1:-backend}"
    ssh_vm "cd ~/ubii && docker compose logs -f --tail=100 '$service'"
    ;;

  # --------------------------------------------------------------------
  status)
    ssh_vm "cd ~/ubii && docker compose ps && echo && df -h / | tail -1"
    ;;

  # --------------------------------------------------------------------
  migrate)
    echo ">> Sincronizando migraciones con la VM..."
    # El runner y los .sql viven en el repo: se suben a ~/ubii/migrations.
    ssh_vm 'mkdir -p ~/ubii/migrations'
    tar -C backend/scripts -cf - migrate.sh -C migrations . \
      | ssh -p "$VM_PORT" -o BatchMode=yes -o StrictHostKeyChecking=no "$VM_HOST" \
          'cd ~/ubii && tar -C migrations -xf -'
    ssh_vm 'chmod +x ~/ubii/migrations/migrate.sh'
    echo "   -> $(ls backend/scripts/migrations/*.sql | wc -l) ficheros enviados"

    echo ">> Aplicando migraciones..."
    # Los ficheros se copian dentro del contenedor: es donde vive el cliente
    # de Postgres (la VM no tiene psql instalado).
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -c 'rm -rf /tmp/migrations && mkdir -p /tmp/migrations' && docker compose cp migrations/. postgres:/tmp/migrations/"

    # El runner registra cada version aplicada en
    # public.ubii_schema_migrations: se puede volver a ejecutar sin
    # duplicar nada.
    #
    # La imagen de Supabase usa `supabase_admin` como superusuario y NO crea
    # el rol `postgres`; un Postgres vanilla si. Se prueban los dos.
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -s" <<'REMOTE'
set -uo pipefail
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
export PGHOST=localhost PGPORT=5432 PGDATABASE=postgres
for usuario in supabase_admin postgres; do
    if psql -U "$usuario" -c 'SELECT 1' >/dev/null 2>&1; then
        export PGUSER="$usuario"
        break
    fi
done
if [ -z "${PGUSER:-}" ]; then
    echo "ERROR: no se pudo conectar con ningun superusuario (supabase_admin, postgres)." >&2
    exit 1
fi
bash /tmp/migrations/migrate.sh
REMOTE

    echo ">> Migraciones aplicadas."
    ;;

  # --------------------------------------------------------------------
  migrate-status)
    echo ">> Estado de las migraciones en la VM..."
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -s" <<'REMOTE'
set -uo pipefail
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
export PGHOST=localhost PGPORT=5432 PGDATABASE=postgres
for usuario in supabase_admin postgres; do
    if psql -U "$usuario" -c 'SELECT 1' >/dev/null 2>&1; then
        export PGUSER="$usuario"
        break
    fi
done
bash /tmp/migrations/migrate.sh --status
REMOTE
    ;;

  # --------------------------------------------------------------------
  seed-staff)
    # Uso: ./deploy.sh seed-staff <email> <nombre> <cedula> [rol] [branch_code]
    email="${1:?email}"; nombre="${2:?nombre}"; cedula="${3:?cedula}"
    rol="${4:-analyst}"; branch="${5:-}"
    # Roles validos: el CHECK de ubii_staff los admite todos.
    case "$rol" in
      analyst|supervisor|collector|kyc_officer|admin) ;;
      *) echo "ERROR: rol desconocido: $rol" >&2
         echo "   Use: analyst, supervisor, collector, kyc_officer, admin" >&2
         exit 1 ;;
    esac
    echo ">> Creando prestamista: $email ($rol)"

    # El usuario debe existir en Supabase Auth con email confirmado y NO debe estar pre-vinculado a un prestatario.
    ssh_vm "cd ~/ubii && docker compose exec -T postgres bash -s" <<REMOTE
set -uo pipefail
export PGPASSWORD="\${POSTGRES_PASSWORD:-}"
export PGHOST=localhost PGPORT=5432 PGDATABASE=postgres
for u in supabase_admin postgres; do
    psql -U "\$u" -c 'SELECT 1' >/dev/null 2>&1 && { export PGUSER="\$u"; break; }
done
psql -U "\$PGUSER" -d postgres -v ON_ERROR_STOP=1 \
  -v staff_email="$email" -v staff_name="$nombre" -v staff_cedula="$cedula" \
  -v staff_role="$rol" -v staff_branch="$branch" <<'SQL'
\set ON_ERROR_STOP on
DO $$
DECLARE
  v_user_id UUID;
BEGIN
  SELECT id INTO v_user_id FROM auth.users WHERE LOWER(email) = LOWER(:'staff_email') LIMIT 1;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'El usuario % no existe en auth.users.', :'staff_email';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ubii_profiles WHERE auth_user_id = v_user_id) THEN
    RAISE EXCEPTION 'Conflicto: la cuenta % ya pertenece a un perfil de prestatario.', :'staff_email';
  END IF;
END $$;

INSERT INTO public.ubii_branches (code, name, region)
VALUES ('PRIN', 'Principal', 'Caracas')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.ubii_staff (auth_user_id, email, full_name, cedula_type, cedula_number, role, branch_id, status)
SELECT u.id, u.email, :'staff_name', UPPER(substr(:'staff_cedula', 1, 1)), regexp_replace(:'staff_cedula', '[^0-9]', '', 'g'),
       :'staff_role', (SELECT id FROM public.ubii_branches WHERE code = :'staff_branch'), 'active'
FROM auth.users u
WHERE LOWER(u.email) = LOWER(:'staff_email')
ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role;
SQL
REMOTE
    echo ">> Prestamista creado."
    ;;

  # --------------------------------------------------------------------
  tunnel)
    # Requiere un token de Cloudflare Tunnel. Sin token, no hay URL publica.
    token="${CLOUDFLARE_TOKEN:-}"
    if [ -z "$token" ]; then
      echo "ERROR: define CLOUDFLARE_TOKEN o usa 'cloudflared tunnel login' en la VM."
      echo "       Alternativa: Tailscale (sudo tailscale up)."
      exit 1
    fi
    echo ">> Publicando por HTTPS (cloudflared)..."
    ssh_vm "mkdir -p ~/.cloudflared && echo '$token' > ~/.cloudflared/token && \
      nohup cloudflared tunnel --no-autoupdate run --token '$token' \
      --url http://pwa:80 > /tmp/tunnel.log 2>&1 & sleep 12; cat /tmp/tunnel.log | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | head -1"
    ;;

  # --------------------------------------------------------------------
  verify)
    echo "== Pruebas de humo =="
    ssh_vm "cd ~/ubii && docker compose ps --format '{{.Service}}: {{.Status}}'"
    echo "-- health del backend --"
    ssh_vm "docker exec ubii-backend wget -qO- http://localhost:4000/health 2>/dev/null || echo 'sin respuesta'"
    echo
    echo "-- health de Postgres --"
    ssh_vm "docker exec ubii-postgres pg_isready -U supabase_admin 2>/dev/null || docker exec ubii-postgres pg_isready -U postgres"
    echo "-- health de GoTrue --"
    ssh_vm "docker exec ubii-gotrue wget -qO- http://localhost:9999/health 2>/dev/null || echo 'sin respuesta'"
    ;;

  *)
    sed -n '2,25p' "$0"
    ;;
esac
