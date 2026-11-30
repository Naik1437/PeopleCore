#!/usr/bin/env bash
# Encrypted logical backup + a content MANIFEST (per-table content hashes, constraint/index definition hashes) for restore verification.
# Requires BACKUP_PASSPHRASE in .env. Tables that change while the dump runs are marked volatile (hash taken before AND after the dump).
set -euo pipefail
cd "$(dirname "$0")/.."; set -a; . ./.env; set +a
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE in .env}"
mkdir -p backups; ts=$(date -u +%Y%m%dT%H%M%SZ); out="backups/peoplecore-$ts.dump.enc"
MANIFEST_SQL="select 'table:'||table_name||'|'||md5(query_to_xml(format('select * from public.%I as t order by t::text', table_name), false, false, '')::text) from information_schema.tables where table_schema='public' and table_type='BASE TABLE' union all select 'constraints|'||md5(string_agg(conrelid::regclass::text||conname||pg_get_constraintdef(oid), ',' order by conrelid::regclass::text, conname)) from pg_constraint where connamespace='public'::regnamespace union all select 'indexes|'||md5(string_agg(indexdef, ',' order by indexname)) from pg_indexes where schemaname='public' order by 1"
manifest() { docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -c "$MANIFEST_SQL"; }
before=$(manifest)
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$out"
after=$(manifest)
{ echo "# backup $ts; lines present in both snapshots are stable; 'volatile:' tables changed during the dump and are excluded from strict comparison"
  comm -12 <(echo "$before") <(echo "$after")
  comm -3 <(echo "$before") <(echo "$after") | sed -E 's/^\s*//; s/\|.*$//; s/^/volatile:/' | sort -u
} > "${out%.dump.enc}.manifest"
echo "$out"
# Retention: keep the newest ${BACKUP_KEEP:-7}
for ext in dump.enc manifest; do ls -1t backups/*.$ext 2>/dev/null | tail -n +$(( ${BACKUP_KEEP:-7} + 1 )) | xargs -r rm -f; done
