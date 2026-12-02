#!/usr/bin/env bash
set -euo pipefail

SNAP="${SNAP:-/opt/reponto/apresentacao.sql}"
APP_DIR="${APP_DIR:-}"
PROJECT="${PROJECT:-}"
REGRAVAR=0
SECO=0

uso() {
  echo "uso: apresentacao [--regravar] [--seco]"
  echo
  echo "  volta o banco ao estado do scripts/popular_demo.py"
  echo "  --regravar  refaz o retrato rodando o script de novo (mais lento)"
  echo "  --seco      só mostra o que seria feito"
  echo
  echo "  variáveis: APP_DIR=/etc/dokploy/compose/<app>/code  SNAP=/caminho/retrato.sql"
}

for arg in "$@"; do
  case "$arg" in
    --regravar) REGRAVAR=1 ;;
    --seco) SECO=1 ;;
    -h|--help) uso; exit 0 ;;
    *) echo "opção desconhecida: $arg"; uso; exit 1 ;;
  esac
done

rodar() {
  if [ "$SECO" = 1 ]; then printf '+ %s\n' "$*"; else "$@"; fi
}

if [ -z "$APP_DIR" ]; then
  candidatos=()
  for dir in /etc/dokploy/compose/*/code; do
    if [ -f "$dir/docker-compose.dokploy.yml" ]; then candidatos+=("$dir"); fi
  done
  if [ "${#candidatos[@]}" -eq 1 ]; then APP_DIR="${candidatos[0]}"; fi
fi
if [ -z "$APP_DIR" ] || [ ! -f "$APP_DIR/docker-compose.dokploy.yml" ]; then
  echo "não achei o compose do app em /etc/dokploy/compose/*/code"
  echo "defina APP_DIR, ex.: APP_DIR=/etc/dokploy/compose/reponto/code apresentacao"
  exit 1
fi
if [ -z "$PROJECT" ]; then PROJECT="$(basename "$(dirname "$APP_DIR")")"; fi

achar() {
  docker ps --filter "label=com.docker.compose.project=$PROJECT" \
            --filter "label=com.docker.compose.service=$1" \
            --format '{{.Names}}' | head -n 1
}

DB="$(achar db)"
APP="$(achar backend)"
if [ -z "$DB" ] || [ -z "$APP" ]; then
  echo "containers do projeto '$PROJECT' não encontrados (db='$DB' backend='$APP')"
  echo "projetos em execução:"
  docker ps --format '{{.Label "com.docker.compose.project"}}' | sort -u
  echo "defina PROJECT=<nome do projeto>"
  exit 1
fi

PGUSER="$(docker exec "$DB" printenv POSTGRES_USER)"
PGDB="$(docker exec "$DB" printenv POSTGRES_DB)"
PGPASSWORD="$(docker exec "$DB" printenv POSTGRES_PASSWORD)"
PSQL=(docker exec -i -e "PGPASSWORD=$PGPASSWORD" "$DB" psql -U "$PGUSER" -d "$PGDB" -v ON_ERROR_STOP=1)

limpar() {
  echo "limpando o banco..."
  rodar "${PSQL[@]}" -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"
}

reiniciar() {
  echo "reiniciando o backend..."
  rodar docker restart "$APP" > /dev/null
  if [ "$SECO" = 1 ]; then return; fi
  for _ in $(seq 1 120); do
    estado="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$APP")"
    case "$estado" in
      healthy|running) echo "backend $estado"; return ;;
      unhealthy) echo "backend ficou unhealthy"; docker logs --tail 40 "$APP"; exit 1 ;;
    esac
    sleep 5
  done
  echo "o backend não ficou pronto em 10 minutos"
  docker logs --tail 40 "$APP"
  exit 1
}

popular() {
  echo "rodando scripts/popular_demo.py dentro do backend (pode levar alguns minutos)..."
  rodar docker exec -i "$APP" python - < "$APP_DIR/scripts/popular_demo.py"
}

retratar() {
  echo "gravando retrato em $SNAP"
  if [ "$SECO" = 1 ]; then
    printf '+ docker exec -e PGPASSWORD=*** %s pg_dump -U %s -d %s > %s\n' "$DB" "$PGUSER" "$PGDB" "$SNAP"
    return
  fi
  mkdir -p "$(dirname "$SNAP")"
  docker exec -e "PGPASSWORD=$PGPASSWORD" "$DB" pg_dump -U "$PGUSER" -d "$PGDB" --no-owner --no-privileges > "$SNAP"
}

restaurar() {
  echo "restaurando retrato $SNAP"
  if [ ! -s "$SNAP" ]; then echo "retrato vazio ou inexistente: $SNAP"; exit 1; fi
  rodar "${PSQL[@]}" < "$SNAP"
}

limpar
if [ "$REGRAVAR" = 1 ] || [ ! -s "$SNAP" ]; then
  reiniciar
  popular
  retratar
else
  restaurar
  reiniciar
fi

echo
echo "banco de volta ao estado do script"
echo "login: demo@reponto.com.br / reponto123"
