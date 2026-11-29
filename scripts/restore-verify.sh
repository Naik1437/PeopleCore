#!/usr/bin/env bash
# Restores a backup into a throwaway database and checks row counts, then drops it.
set -euo pipefail
cd "$(dirname "$0")/.."; set -a; . ./.env; set +a
file="${1:?usage: restore-verify.sh backups/<file>.dump.enc}"; scratch="restore_verify_$$"
psql() { docker compose exec -T postgres psql -U "$POSTGRES_USER" "$@"; }
psql -d postgres -c "create database $scratch" >/dev/null
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$file" \
  | docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$scratch" --no-owner
users=$(psql -d "$scratch" -tA -c "select count(*) from users")
emps=$(psql -d "$scratch" -tA -c "select count(*) from employees")
psql -d postgres -c "drop database $scratch" >/dev/null
echo "restore verified: users=$users employees=$emps"
[ "$users" -gt 0 ]
