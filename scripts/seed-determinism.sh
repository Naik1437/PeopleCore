#!/usr/bin/env bash
# Proves seed determinism + interruption recovery on a SCRATCH database (never the demo data).
set -euo pipefail
cd "$(dirname "$0")/.."; set -a; . ./.env; set +a
P="docker compose exec -T postgres psql -U $POSTGRES_USER"
digest() { $P -d "$1" -tA -c "select md5(string_agg(x,'|' order by x)) from (select code||full_name||email||hire_date::text||coalesce(terminated_at::text,'') x from employees union all select e.code||a.work_date::text||a.worked_minutes::text||a.late_minutes::text||a.overtime_minutes::text from attendance_records a join employees e on e.id=a.employee_id union all select e.code||l.start_date::text||l.days::text||l.status::text from leave_requests l join employees e on e.id=l.employee_id union all select e.code||t.code||b.year::text||b.used::text from leave_balances b join employees e on e.id=b.employee_id join leave_types t on t.id=b.leave_type_id) t"; }
run_seed() { DATABASE_URL="postgres://$POSTGRES_USER:$POSTGRES_PASSWORD@localhost:5470/$1" npx tsx apps/api/src/db/migrate.ts >/dev/null; DATABASE_URL="postgres://$POSTGRES_USER:$POSTGRES_PASSWORD@localhost:5470/$1" "${@:2}" npx tsx apps/api/src/db/seed.ts; }
for d in seed_a seed_b seed_c; do $P -d postgres -c "drop database if exists $d" >/dev/null; $P -d postgres -c "create database $d" >/dev/null; done
trap 'for d in seed_a seed_b seed_c; do $P -d postgres -c "drop database if exists $d" >/dev/null 2>&1; done' EXIT
run_seed seed_a env >/dev/null; run_seed seed_b env >/dev/null
A=$(digest seed_a); B=$(digest seed_b); echo "run A digest: $A"; echo "run B digest: $B"; [ "$A" = "$B" ] || { echo "FAIL: seed not deterministic"; exit 1; }
if run_seed seed_c env SEED_FAIL_INJECT=after-employees >/dev/null 2>&1; then echo "FAIL: injected interruption did not abort"; exit 1; fi
echo "after interrupted seed: extended employees = $($P -d seed_c -tA -c "select count(*) from employees where code >= 'E006'") (expect 0, rolled back)"
run_seed seed_c env >/dev/null; C=$(digest seed_c); echo "recovered digest:  $C"; [ "$A" = "$C" ] || { echo "FAIL: recovery digest differs"; exit 1; }
echo "seed deterministic and recoverable after interruption"
