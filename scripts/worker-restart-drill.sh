#!/usr/bin/env bash
# Live drill on the running stack using ISOLATED rows (it-drill-* recipients, removed afterwards): Redis outage + worker restart + stale claim.
set -euo pipefail
cd "$(dirname "$0")/.."; set -a; . ./.env; set +a
P="docker compose exec -T postgres psql -U $POSTGRES_USER -d $POSTGRES_DB -tA"
API=http://localhost:4070/api/v1
TOK=$(curl -s -X POST $API/auth/login -H 'content-type: application/json' -d "{\"email\":\"admin@peoplecore.test\",\"password\":\"$SEED_PASSWORD\"}" | node -pe "JSON.parse(require('fs').readFileSync(0)).accessToken")
KEY="drill:$(date +%s)"; trap '$P -c "delete from outbox where recipient like '"'"'it-drill-%'"'"'" >/dev/null' EXIT
echo "1) insert a pending outbox row and a STALE claim (dead worker claimed it 10 minutes ago)"
$P -c "insert into outbox (kind, recipient, subject, body, idempotency_key, claimed_at, claim_token, attempts) values ('email','it-drill-1@peoplecore.test','Drill: stale claim','b','$KEY', now() - interval '10 minutes', gen_random_uuid(), 1)" >/dev/null
echo "2) Redis outage: stop redis for 8s while the API keeps serving"
docker compose stop redis >/dev/null; sleep 3
echo "   API during outage: /health=$(curl -s -o /dev/null -w '%{http_code}' localhost:4070/health) /ready=$(curl -s -o /dev/null -w '%{http_code}' localhost:4070/ready) (readiness must report not-ready)"
sleep 5; docker compose start redis >/dev/null; sleep 6
echo "   after recovery: /ready=$(curl -s -o /dev/null -w '%{http_code}' localhost:4070/ready)"
echo "3) worker restart"
docker compose restart worker >/dev/null
for i in $(seq 1 30); do [ "$(docker compose ps worker --format '{{.Health}}')" = healthy ] && break; sleep 2; done
echo "   worker health: $(docker compose ps worker --format '{{.Health}}')"
echo "4) trigger the scheduled sweep path; stale claim must be recovered and delivered through the SMTP sandbox"
curl -s -X POST $API/admin/outbox/sweep -H "authorization: Bearer $TOK" >/dev/null
for i in $(seq 1 40); do s=$($P -c "select status from outbox where idempotency_key='$KEY'"); [ "$s" = sent ] && break; sleep 3; done
echo "   outbox status: $s ; provider_ref: $($P -c "select provider_ref from outbox where idempotency_key='$KEY'")"
echo "   sandbox mailbox contains it: $(curl -s 'http://localhost:8025/api/v1/search?query=subject:%22Drill:%20stale%20claim%22' | node -pe "JSON.parse(require('fs').readFileSync(0)).messages_count") message(s)"
[ "$s" = sent ] && echo "DRILL PASSED" || { echo "DRILL FAILED"; exit 1; }
