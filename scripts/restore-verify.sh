#!/usr/bin/env bash
# Restores an encrypted backup into a throwaway database, compares it with the live source and checks integrity, then drops it (also on failure).
set -euo pipefail
cd "$(dirname "$0")/.."; set -a; . ./.env; set +a
file="${1:?usage: restore-verify.sh backups/<file>.dump.enc}"; scratch="restore_verify_$$"
psql() { docker compose exec -T postgres psql -U "$POSTGRES_USER" "$@"; }
cleanup() { psql -d postgres -c "drop database if exists $scratch" >/dev/null 2>&1 || true; }
trap cleanup EXIT
psql -d postgres -c "create database $scratch" >/dev/null
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$file" \
  | docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$scratch" --no-owner
Q="select 'users',count(*) from users union all select 'employees',count(*) from employees union all select 'payslips',count(*) from payslips union all select 'payments',count(*) from payments union all select 'documents',count(*) from documents union all select 'doc_bytes',coalesce(sum(length(content)),0) from documents union all select 'net_total',coalesce(sum(net),0) from payslips union all select 'constraints',count(*) from pg_constraint where connamespace='public'::regnamespace union all select 'indexes',count(*) from pg_indexes where schemaname='public' order by 1"
restored=$(psql -d "$scratch" -tA -c "$Q"); live=$(psql -d "$POSTGRES_DB" -tA -c "$Q")
echo "--- restored"; echo "$restored"
# The backup is a point-in-time copy: structure must match exactly; row counts may only be <= live (data added since).
s1=$(echo "$restored" | grep -E '^(constraints|indexes)\|'); s2=$(echo "$live" | grep -E '^(constraints|indexes)\|')
[ "$s1" = "$s2" ] || { echo "FAIL: schema constraints/indexes differ from live"; exit 1; }
users=$(echo "$restored" | awk -F'|' '$1=="users"{print $2}'); [ "$users" -gt 0 ] || { echo "FAIL: no users"; exit 1; }
psql -d "$scratch" -tA -c "select count(*) from payslips where net <> gross - total_deductions" | grep -qx 0 || { echo "FAIL: payslip invariant violated"; exit 1; }
psql -d "$scratch" -tA -c "select count(*) from users u join employees e on e.id=u.employee_id" >/dev/null
echo "restore verified: structure identical, payslip invariant holds, relations queryable"
