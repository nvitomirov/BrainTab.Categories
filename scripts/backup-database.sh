#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

: "${BACKUP_AGE_RECIPIENT:?Set the public recipient for the offline recovery identity}"
: "${SUPABASE_PG_CONNECTION:?Set the libpq connection string}"
: "${PGPASSWORD:?Set the database password separately}"
: "${DEPLOY_REVISION:?Set the full release commit SHA}"
[[ "$DEPLOY_REVISION" =~ ^[a-fA-F0-9]{40}$ ]] || { echo 'A full release commit SHA is required.' >&2; exit 1; }

output="${BACKUP_DIRECTORY:-/backup}"
mkdir -p "$output"
for name in categories.dump.age categories.dump.age.sha256 backup-info.txt; do
    [[ ! -e "$output/$name" ]] || { echo 'Use an empty backup output directory.' >&2; exit 1; }
done
staging="$(mktemp -d "$output/.backup.XXXXXXXX")"
trap 'rm -rf -- "$staging"' EXIT

# Validate the public recipient before opening a database connection. No private key is used.
age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$staging/recipient-check.age" < /dev/null
export PGSSLMODE=verify-full

# pipefail prevents a failed pg_dump from publishing a valid encryption of an incomplete dump.
# The plaintext archive exists only in the pipe, never in an output file or artifact.
pg_dump --dbname "$SUPABASE_PG_CONNECTION" --schema=public --format=custom \
    --no-owner --no-privileges --lock-wait-timeout=30s \
    | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$staging/categories.dump.age"
test -s "$staging/categories.dump.age"
(
    cd "$staging"
    sha256sum categories.dump.age > categories.dump.age.sha256
)
printf 'revision=%s\ncreated_utc=%s\nschema=public\nformat=pg_dump-custom\n' \
    "${DEPLOY_REVISION,,}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$staging/backup-info.txt"
for name in categories.dump.age categories.dump.age.sha256 backup-info.txt; do
    mv -- "$staging/$name" "$output/$name"
done
echo 'Encrypted application backup completed.'
