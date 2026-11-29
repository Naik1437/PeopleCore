#!/usr/bin/env bash
# Encrypted logical backup of the PeopleCore database. Requires BACKUP_PASSPHRASE in .env.
set -euo pipefail
cd "$(dirname "$0")/.."; set -a; . ./.env; set +a
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE in .env}"
mkdir -p backups; out="backups/peoplecore-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$out"
echo "$out"
# Retention: keep the newest ${BACKUP_KEEP:-7}
ls -1t backups/*.dump.enc 2>/dev/null | tail -n +$(( ${BACKUP_KEEP:-7} + 1 )) | xargs -r rm -f
