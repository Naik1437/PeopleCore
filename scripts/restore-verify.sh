#!/usr/bin/env bash
# Restores an encrypted backup into a throwaway database and compares it to the manifest taken at backup time
# (per-table content hashes incl. document bytes, constraint and index definition hashes). Drops the scratch DB, even on failure.
set -euo pipefail
cd "$(dirname "$0")/.."; set -a; . ./.env; set +a
file="${1:?usage: restore-verify.sh backups/<file>.dump.enc}"; manifest="${file%.dump.enc}.manifest"; [ -f "$manifest" ] || { echo "no manifest for $file"; exit 1; }
scratch="restore_verify_$$"
psql() { docker compose exec -T postgres psql -U "$POSTGRES_USER" "$@"; }
trap 'psql -d postgres -c "drop database if exists $scratch" >/dev/null 2>&1 || true' EXIT
psql -d postgres -c "create database $scratch" >/dev/null
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$file" | docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$scratch" --no-owner
MANIFEST_SQL="select 'table:'||table_name||'|'||md5(query_to_xml(format('select * from public.%I as t order by t::text', table_name), false, false, '')::text) from information_schema.tables where table_schema='public' and table_type='BASE TABLE' union all select 'constraints|'||md5(string_agg(conrelid::regclass::text||conname||pg_get_constraintdef(oid), ',' order by conrelid::regclass::text, conname)) from pg_constraint where connamespace='public'::regnamespace union all select 'indexes|'||md5(string_agg(indexdef, ',' order by indexname)) from pg_indexes where schemaname='public' order by 1"
restored=$(psql -d "$scratch" -tA -c "$MANIFEST_SQL")
stable=$(grep -v '^#' "$manifest" | grep -v '^volatile:' || true); volatile=$(grep '^volatile:' "$manifest" | sed 's/^volatile://' || true)
fail=0; checked=0
while IFS= read -r line; do [ -z "$line" ] && continue; checked=$((checked+1)); echo "$restored" | grep -qxF "$line" || { echo "MISMATCH: ${line%%|*}"; fail=1; }; done <<< "$stable"
echo "compared $checked stable hashes (tables with document bytes, payslips, users, constraint + index definitions); volatile (changed during dump, excluded): $(echo $volatile | tr '\n' ' ')"
echo "$restored" | grep -E "^table:(documents|payslips|users|employees)\|" | sed 's/^/  restored /'
psql -d "$scratch" -tA -c "select 'payslip invariant violations: '||count(*) from payslips where net <> gross - total_deductions"
[ "$fail" = 0 ] || { echo "FAIL: restored data differs from the backup-time manifest"; exit 1; }
echo "restore verified: all stable content hashes, constraint definitions and index definitions are identical to the source at backup time"
