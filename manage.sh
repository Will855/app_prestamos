#!/usr/bin/env bash
# Utilidad de control rápido para el entorno Frappe Lending

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

case "$1" in
  start)
    echo "Iniciando bench en modo desarrollo..."
    docker compose up -d
    docker compose exec -it -w /workspace/frappe-bench frappe bench start
    ;;
  shell)
    echo "Abriendo terminal bash dentro del contenedor..."
    docker compose exec -it -w /workspace/frappe-bench frappe bash
    ;;
  stop)
    echo "Deteniendo los contenedores..."
    docker compose stop
    ;;
  restart)
    docker compose restart
    ;;
  status)
    docker compose ps
    ;;
  pwa)
    echo "Iniciando servidor de desarrollo PWA Móvil..."
    cd "$DIR/ubii-lending-pwa" && npm run dev
    ;;
  *)
    echo "Uso: ./manage.sh {start|shell|stop|restart|status|pwa}"
    ;;
esac
