#!/usr/bin/env bash
# Repeatable production-like deployment on any Docker host (VM or laptop). Idempotent; safe to re-run.
#   bash scripts/deploy.sh            # build, migrate, start, smoke-test
#   bash scripts/deploy.sh --backup   # take an encrypted DB backup first (recommended before schema changes)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || { echo ".env missing - copy .env.example and set real secrets"; exit 1; }
set -a; . ./.env; set +a
if grep -Eq 'change-me' .env; then echo "Refusing to deploy: placeholder secrets (change-me) found in .env"; exit 1; fi
C="docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile proxy"
[ "${1:-}" = "--backup" ] && bash scripts/backup.sh
export COMPOSE_PARALLEL_LIMIT=${COMPOSE_PARALLEL_LIMIT:-2}   # low-RAM hosts
$C build
$C up -d              # `migrate` runs to completion first (api/worker/analytics depend on it)
echo "waiting for health..."
for i in $(seq 1 40); do
  n=$($C ps --format '{{.Health}}' | grep -c healthy || true); [ "$n" -ge 6 ] && break; sleep 3
done
# smoke tests through the proxy only (the only published entrypoint)
HTTPS="https://${SITE_ADDRESS:-localhost}:${PROXY_HTTPS_PORT:-8471}"
curl -skf "$HTTPS/health" >/dev/null && echo "proxy->api health OK"
curl -skf -o /dev/null "$HTTPS/" && echo "proxy->web OK"
echo "deployed. rollback: git checkout <previous tag> && bash scripts/deploy.sh ; data: bash scripts/restore-verify.sh backups/<file>"
