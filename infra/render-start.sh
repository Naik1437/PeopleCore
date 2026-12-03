#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?Runtime database required}"
: "${MIGRATION_DATABASE_URL:?Migration database required}"
: "${ANALYTICS_DATABASE_URL:?Analytics database required}"
: "${APP_DB_PASSWORD:?Runtime role password required}"
: "${ANALYTICS_DB_PASSWORD:?Analytics role password required}"
: "${JWT_ACCESS_SECRET:?JWT secret required}"
: "${INTERNAL_SERVICE_TOKEN:?Internal token required}"
: "${WEBHOOK_SECRET:?Webhook secret required}"
export PORT="${PORT:-10000}" REDIS_URL=redis://127.0.0.1:6379
export PAYROLL_SERVICE_URL=http://127.0.0.1:8071 ANALYTICS_SERVICE_URL=http://127.0.0.1:8070
export CORS_ORIGINS="${RENDER_EXTERNAL_URL:-http://localhost:10000}"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=96}"
(cd apps/api && DATABASE_URL="$MIGRATION_DATABASE_URL" node dist/db/migrate.js && DATABASE_URL="$MIGRATION_DATABASE_URL" node dist/db/roles.js)
unset MIGRATION_DATABASE_URL APP_DB_PASSWORD ANALYTICS_DB_PASSWORD
if [[ "${ALLOW_DEMO_SEED:-false}" == true ]]; then
    node apps/api/dist/db/seed.js
fi
unset SEED_PASSWORD ALLOW_DEMO_SEED
pids=()
cleanup(){ trap - EXIT; for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; wait || true; }
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
redis-server --bind 127.0.0.1 --save "" --appendonly no --maxmemory 24mb --maxmemory-policy noeviction & pids+=($!)
mailpit --smtp 127.0.0.1:1025 --listen 127.0.0.1:8025 & pids+=($!)
(cd /srv/payroll && /opt/python/bin/uvicorn app.main:app --host 127.0.0.1 --port 8071) & pids+=($!)
(cd /srv/analytics && DATABASE_URL="$ANALYTICS_DATABASE_URL" /opt/python/bin/uvicorn app.main:app --host 127.0.0.1 --port 8070) & pids+=($!)
(cd apps/api && PORT=4070 node dist/server.js) & pids+=($!)
(cd apps/api && SMTP_HOST=127.0.0.1 SMTP_PORT=1025 SMTP_SANDBOX_API=http://127.0.0.1:8025 node dist/worker.js) & pids+=($!)
(cd /srv/web && PORT=3070 HOSTNAME=127.0.0.1 node apps/web/server.js) & pids+=($!)
for uri in http://127.0.0.1:8070/health http://127.0.0.1:8071/health http://127.0.0.1:4070/ready http://127.0.0.1:3070/api/health http://127.0.0.1:8025/livez; do
  ready=false
  for i in $(seq 1 90); do
    if curl -fsS --max-time 5 "$uri" >/dev/null; then ready=true; break; fi
    sleep 1
  done
  [[ "$ready" == true ]] || exit 1
done
for i in $(seq 1 30); do [[ -e /tmp/worker.hb ]] && break; sleep 1; done
[[ -e /tmp/worker.hb ]] || exit 1
caddy run --config infra/Caddyfile.render --adapter caddyfile & pids+=($!)
wait -n "${pids[@]}"
exit 1
