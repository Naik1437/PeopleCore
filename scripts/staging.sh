#!/usr/bin/env bash
# Reproducible isolated staging (compose project `peoplecore-staging`). Uses generated throw-away secrets in .env.staging (git-ignored).
#   up      create .env.staging (once), start postgres/redis/mailpit/migrate/api/payroll/analytics/worker, seed synthetic data
#   verify  health, login, RBAC, payroll run + replay, analytics, background jobs delivered through the staging SMTP sandbox
#   down    stop and DELETE staging volumes and .env.staging
set -euo pipefail
cd "$(dirname "$0")/.."
C="docker compose --env-file .env.staging -p peoplecore-staging -f docker-compose.yml -f docker-compose.staging.yml"
rnd() { node -e "console.log(require('crypto').randomBytes($1).toString('hex'))"; }
js() { node -pe "$1"; }
case "${1:-}" in
  up)
    if [ ! -f .env.staging ]; then
      {
        echo "NODE_ENV=production"; echo "POSTGRES_USER=staging"; echo "POSTGRES_PASSWORD=$(rnd 16)"; echo "POSTGRES_DB=peoplecore_staging"
        echo "JWT_ACCESS_SECRET=$(rnd 32)"; echo "INTERNAL_SERVICE_TOKEN=$(rnd 16)"; echo "WEBHOOK_SECRET=$(rnd 16)"
        echo "APP_DB_PASSWORD=$(rnd 16)"; echo "ANALYTICS_DB_PASSWORD=$(rnd 16)"; echo "SEED_PASSWORD=$(rnd 9)-Aa1"; echo "BACKUP_PASSPHRASE=$(rnd 16)"
        echo "CORS_ORIGINS=http://localhost:3170"; echo "NEXT_PUBLIC_API_URL=http://localhost:4170"; echo "LOGIN_RATE_LIMIT_PER_MIN=200"; echo "SITE_ADDRESS=localhost"
      } > .env.staging
    fi
    export COMPOSE_PARALLEL_LIMIT=2
    $C up -d --no-build postgres redis mailpit
    $C up -d --no-build migrate api payroll analytics worker
    set -a; . ./.env.staging; set +a
    for i in $(seq 1 40); do [ "$($C ps api --format '{{.Health}}')" = healthy ] && break; sleep 3; done
    DATABASE_URL="postgres://$POSTGRES_USER:$POSTGRES_PASSWORD@localhost:5570/$POSTGRES_DB" npx tsx apps/api/src/db/seed.ts | tail -1
    echo "staging up: api http://localhost:4170  smtp sandbox UI http://localhost:8125" ;;
  verify)
    set -a; . ./.env.staging; set +a
    U=http://localhost:4170
    ok() { echo "PASS $*"; }
    bad() { echo "FAIL $*"; exit 1; }
    code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
    [ "$(code $U/ready)" = 200 ] && ok "ready (postgres + redis)" || bad ready
    login() { curl -s -X POST $U/api/v1/auth/login -H 'content-type: application/json' -d "{\"email\":\"$1@peoplecore.test\",\"password\":\"$SEED_PASSWORD\"}" | js "JSON.parse(require('fs').readFileSync(0)).accessToken"; }
    EMP=$(login employee); PAY=$(login payroll); HR=$(login hr); MGR=$(login manager); ADM=$(login admin)
    [ -n "$EMP" ] && [ -n "$ADM" ] && ok "five-role login"
    [ "$(code $U/api/v1/employees -H "authorization: Bearer $EMP")" = 403 ] && ok "employee list forbidden" || bad rbac
    ME=$(curl -s $U/api/v1/employees/me -H "authorization: Bearer $EMP" | js "JSON.parse(require('fs').readFileSync(0)).data.id")
    [ "$(code $U/api/v1/employees/$ME/salary -H "authorization: Bearer $HR")" = 403 ] && ok "HR salary denied" || bad salary
    r=$(curl -s -X POST $U/api/v1/payroll/runs -H "authorization: Bearer $PAY" -H 'content-type: application/json' -d '{"year":2025,"month":1}')
    echo "$r" | grep -q '"totalNet":"365600.00"' && ok "payroll run net 365600.00" || bad "payroll: $r"
    curl -s -X POST $U/api/v1/payroll/runs -H "authorization: Bearer $PAY" -H 'content-type: application/json' -d '{"year":2025,"month":1}' | grep -q '"replayed":true' && ok "payroll replay is idempotent" || bad replay
    curl -s $U/api/v1/analytics/summary -H "authorization: Bearer $HR" | grep -q headcount && ok "analytics via FastAPI (read-only role)" || bad analytics
    LT=$(curl -s $U/api/v1/leave/types -H "authorization: Bearer $EMP" | js "JSON.parse(require('fs').readFileSync(0)).data.find(x=>x.code==='AL').id")
    D=$(node -e "const d=new Date(Date.UTC(2028,0,3)+(Date.now()%300)*864e5);while([0,6].includes(d.getUTCDay()))d.setUTCDate(d.getUTCDate()+1);console.log(d.toISOString().slice(0,10))")
    LR=$(curl -s -X POST $U/api/v1/leave/requests -H "authorization: Bearer $EMP" -H 'content-type: application/json' -d "{\"leaveTypeId\":\"$LT\",\"startDate\":\"$D\",\"endDate\":\"$D\"}" | js "JSON.parse(require('fs').readFileSync(0)).data.id")
    curl -s -o /dev/null -X POST $U/api/v1/leave/requests/$LR/decision -H "authorization: Bearer $MGR" -H 'content-type: application/json' -d '{"decision":"approve"}'
    curl -s -o /dev/null -X POST $U/api/v1/admin/outbox/sweep -H "authorization: Bearer $ADM"
    n=0
    for i in $(seq 1 30); do n=$(curl -s "$U/api/v1/admin/outbox?pageSize=10" -H "authorization: Bearer $ADM" | grep -o '"status":"sent"' | wc -l); [ "$n" -ge 3 ] && break; sleep 4; done
    [ "$n" -ge 3 ] && ok "background jobs delivered $n messages via the staging SMTP sandbox" || bad "outbox sent=$n"
    echo "STAGING VERIFIED" ;;
  down) $C down -v --remove-orphans; rm -f .env.staging ;;
  *) echo "usage: staging.sh up|verify|down"; exit 1 ;;
esac
