#!/usr/bin/env bash
# Disposable credential, certificate and backup-recipient rotation rehearsal.
set +x
set -euo pipefail
umask 077

root="$(mktemp -d)"
prefix="dep09-$(openssl rand -hex 8)"
db="$prefix-db"
image="$prefix-backup"
uid="$(id -u):$(id -g)"
revision="$(git rev-parse HEAD)"
: "${DEP09_NPGSQL_PUBLISH:?Publish the Npgsql rehearsal helper first}"
test -f "$DEP09_NPGSQL_PUBLISH/RotationProbe.dll"
admin="$(openssl rand -hex 24)"
old_migrator="$(openssl rand -hex 24)"
new_migrator="$(openssl rand -hex 24)"
old_runtime="$(openssl rand -hex 24)"
new_runtime="$(openssl rand -hex 24)"
cleanup() {
    docker rm -fv "$db" >/dev/null 2>&1 || true
    docker network rm "$prefix" >/dev/null 2>&1 || true
    docker image rm "$image" >/dev/null 2>&1 || true
    rm -rf -- "$root"
}
trap cleanup EXIT
mkdir -p "$root"/{certs,keys,archives}
# Keep CA signing keys separate from the client trust directory.
for generation in old new; do
    openssl req -x509 -newkey rsa:2048 -nodes -days 2 -sha256 \
      -keyout "$root/$generation-ca.key" -out "$root/certs/$generation-ca.crt" \
      -subj "/CN=DEP-09 $generation disposable CA" \
      -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' 2>/dev/null
    openssl req -new -newkey rsa:2048 -nodes -keyout "$root/$generation-server.key" \
      -out "$root/$generation.csr" -subj '/CN=dep09-db' 2>/dev/null
    printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:dep09-db\n' > "$root/server.ext"
    openssl x509 -req -days 2 -sha256 -in "$root/$generation.csr" \
      -CA "$root/certs/$generation-ca.crt" -CAkey "$root/$generation-ca.key" \
      -CAcreateserial -extfile "$root/server.ext" -out "$root/$generation-server.crt" 2>/dev/null
done
old_pin="$(sha256sum "$root/certs/old-ca.crt" | cut -d ' ' -f 1)"
new_pin="$(sha256sum "$root/certs/new-ca.crt" | cut -d ' ' -f 1)"
test "$old_pin" != "$new_pin"
printf '%s  %s\n' "$new_pin" "$root/certs/new-ca.crt" | sha256sum --check --status
if printf '%s  %s\n' "$old_pin" "$root/certs/new-ca.crt" | sha256sum --check --status; then
    echo 'Stale certificate pin accepted' >&2; exit 1
fi
echo 'New certificate pin matches; stale pin rejected (SHA-256, not a production Dockerfile build).'
# Build/pull before making an isolated network; no host ports are published.
docker pull postgres:17-alpine >/dev/null
docker pull mcr.microsoft.com/dotnet/runtime:10.0 >/dev/null
docker build -f docker/backup/Dockerfile -t "$image" . >/dev/null
docker network create --internal "$prefix" >/dev/null
docker run -d --name "$db" --network "$prefix" --network-alias dep09-db --network-alias wrong-name \
    -e "POSTGRES_PASSWORD=$admin" postgres:17-alpine >/dev/null
for i in $(seq 1 60); do
    if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
    if [[ "$i" == 60 ]]; then echo 'Disposable database not ready' >&2; exit 1; fi
done
sql() {
    docker exec -i -u postgres "$db" psql -U postgres -v ON_ERROR_STOP=1 -q >/dev/null
}
sql <<SQL
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE ROLE categories_migrator LOGIN PASSWORD '$old_migrator';
CREATE TABLE public.rotation_probe(payload text);
INSERT INTO rotation_probe VALUES ('synthetic retained result');
CREATE TABLE public."__EFMigrationsHistory" ("MigrationId" text PRIMARY KEY);
INSERT INTO public."__EFMigrationsHistory" VALUES ('synthetic-migration');
GRANT USAGE ON SCHEMA public TO categories_migrator;
GRANT ALL ON rotation_probe TO categories_migrator;
GRANT SELECT ON public."__EFMigrationsHistory" TO categories_migrator;
SQL
sql < deploy/supabase/bootstrap.sql
sql <<SQL
ALTER ROLE categories_app PASSWORD '$old_runtime';
SQL
docker exec -u root "$db" mkdir -p /run/dep09
for generation in old new; do
    docker cp "$root/$generation-server.crt" "$db:/run/dep09/$generation.crt"
    docker cp "$root/$generation-server.key" "$db:/run/dep09/$generation.key"
done
docker exec -u root "$db" sh -c 'chown -R postgres:postgres /run/dep09; chmod 600 /run/dep09/*.key'
select_cert() {
    docker exec -u postgres "$db" sh -c "cp /run/dep09/$1.crt /run/dep09/server.crt; cp /run/dep09/$1.key /run/dep09/server.key; chmod 600 /run/dep09/server.key"
}
select_cert old
sql <<SQL
ALTER SYSTEM SET ssl = 'on';
ALTER SYSTEM SET ssl_cert_file = '/run/dep09/server.crt';
ALTER SYSTEM SET ssl_key_file = '/run/dep09/server.key';
SELECT pg_reload_conf();
SQL
connect() {
    local generation="$1" role="$2" password="$3" host="${4:-dep09-db}"
    docker run --rm --network "$prefix" --user "$uid" \
      -v "$root/certs:/trust:ro" -e "PGPASSWORD=$password" \
      -e PGSSLMODE=verify-full -e "PGSSLROOTCERT=/trust/$generation-ca.crt" \
      --entrypoint psql "$image" "host=$host dbname=postgres user=$role connect_timeout=5" \
      -v ON_ERROR_STOP=1 -Atc 'SELECT payload FROM public.rotation_probe;'
}
expect_success() {
    local result
    result="$(connect "$@")"
    test "$result" = 'synthetic retained result'
}
expect_failure() {
    local pattern="$1"; shift
    local error
    if error="$(connect "$@" 2>&1)"; then
        echo 'Unsafe connection unexpectedly accepted' >&2; exit 1
    fi
    # Match the expected failure class, not an unavailable container or DNS failure.
    if ! grep -Eiq "$pattern" <<< "$error"; then
        echo 'Unexpected connection failure class' >&2; exit 1
    fi
}
npgsql() {
    local generation="$1" role="$2" password="$3" host="${4:-dep09-db}"
    docker run --rm --network "$prefix" --user "$uid" \
      -v "$root/certs:/trust:ro" -v "$DEP09_NPGSQL_PUBLISH:/probe:ro" \
      -e "DEP09_PASSWORD=$password" -e "DEP09_CA=/trust/$generation-ca.crt" \
      -e "DEP09_ROLE=$role" -e "DEP09_HOST=$host" \
      mcr.microsoft.com/dotnet/runtime:10.0 dotnet /probe/RotationProbe.dll
}
expect_npgsql() {
    local expected="$1"; shift
    local actual=0
    npgsql "$@" || actual=$?
    if [[ "$actual" != "$expected" ]]; then
        echo "Npgsql expected exit $expected, got $actual" >&2; exit 1
    fi
}
wait_trust() {
    for i in $(seq 1 20); do
        if connect "$@" >/dev/null 2>&1; then return; fi
        sleep 1
    done
    echo 'TLS rotation did not become ready' >&2; exit 1
}
wait_trust old categories_migrator "$old_migrator"
expect_success old categories_app "$old_runtime"
expect_failure 'does not match host name|hostname mismatch' old categories_app "$old_runtime" wrong-name
expect_failure 'certificate verify failed|certificate verification failed' new categories_app "$old_runtime"
expect_npgsql 0 old categories_migrator "$old_migrator"
expect_npgsql 0 old categories_app "$old_runtime"
expect_npgsql 11 old categories_app "$old_runtime" wrong-name
expect_npgsql 11 new categories_app "$old_runtime"
# The identities stay in a separate directory, never mounted by the backup producer.
for generation in old new; do
    docker run --rm --network none --user "$uid" -v "$root/keys:/keys" \
      --entrypoint age-keygen "$image" -o "/keys/$generation.txt" >/dev/null 2>&1
done
recipient() {
    docker run --rm --network none --user "$uid" -v "$root/keys:/keys:ro" --entrypoint age-keygen "$image" -y "/keys/$1.txt"
}
backup() {
    local generation="$1" password="$2" public_recipient
    public_recipient="$(recipient "$generation")"
    mkdir "$root/archives/$generation"
    docker run --rm --network "$prefix" --user "$uid" \
      -v "$root/certs:/trust:ro" -v "$root/archives/$generation:/backup" \
      -e "PGPASSWORD=$password" -e "PGSSLROOTCERT=/trust/$generation-ca.crt" \
      -e 'SUPABASE_PG_CONNECTION=host=dep09-db dbname=postgres user=categories_migrator' \
      -e "BACKUP_AGE_RECIPIENT=$public_recipient" -e "DEPLOY_REVISION=$revision" "$image" >/dev/null
}
backup old "$old_migrator"
old_archive_sha="$(sha256sum "$root/archives/old/categories.dump.age" | cut -d ' ' -f 1)"
rotate_roles() {
    sql <<SQL
ALTER ROLE categories_migrator PASSWORD '$1';
ALTER ROLE categories_app PASSWORD '$2';
SQL
}
rotate_roles "$new_migrator" "$new_runtime"
select_cert new
echo 'SELECT pg_reload_conf();' | sql
wait_trust new categories_migrator "$new_migrator"
expect_success new categories_app "$new_runtime"
expect_failure 'certificate verify failed|certificate verification failed' old categories_app "$new_runtime"
expect_failure 'password authentication failed' new categories_app "$old_runtime"
expect_failure 'password authentication failed' new categories_migrator "$old_migrator"
expect_failure 'does not match host name|hostname mismatch' new categories_app "$new_runtime" wrong-name
expect_npgsql 0 new categories_migrator "$new_migrator"
expect_npgsql 0 new categories_app "$new_runtime"
expect_npgsql 11 old categories_app "$new_runtime"
expect_npgsql 11 new categories_app "$new_runtime" wrong-name
expect_npgsql 10 new categories_migrator "$old_migrator"
expect_npgsql 10 new categories_app "$old_runtime"
backup new "$new_migrator"
# Verify the previous configuration can actually be re-established in the disposable target.
rotate_roles "$old_migrator" "$old_runtime"
select_cert old
echo 'SELECT pg_reload_conf();' | sql
wait_trust old categories_migrator "$old_migrator"
expect_success old categories_app "$old_runtime"
expect_failure 'password authentication failed' old categories_app "$new_runtime"
expect_npgsql 0 old categories_migrator "$old_migrator"
expect_npgsql 0 old categories_app "$old_runtime"
expect_npgsql 10 old categories_app "$new_runtime"
select_cert new
rotate_roles "$new_migrator" "$new_runtime"
echo 'SELECT pg_reload_conf();' | sql
wait_trust new categories_migrator "$new_migrator"
expect_success new categories_app "$new_runtime"
expect_npgsql 0 new categories_migrator "$new_migrator"
expect_npgsql 0 new categories_app "$new_runtime"
echo 'Both roles, libpq/Npgsql TLS hostname and chain, runtime write/history-read limits, rotation and return to prior configuration verified.'
# The old ciphertext and its checksum must survive recipient change byte-for-byte.
test "$(sha256sum "$root/archives/old/categories.dump.age" | cut -d ' ' -f 1)" = "$old_archive_sha"
for generation in old new; do
    (cd "$root/archives/$generation"; sha256sum --check --status categories.dump.age.sha256)
    docker exec -u postgres "$db" createdb -U postgres "restored_$generation"
    # The offline-identity-equivalent mount exists only in this disposable restore client.
    restored="$(docker run --rm --network "$prefix" --user "$uid" \
      -v "$root/certs:/trust:ro" -v "$root/keys:/keys:ro" -v "$root/archives/$generation:/archive:ro" \
      -e "PGPASSWORD=$admin" -e PGSSLMODE=verify-full -e PGSSLROOTCERT=/trust/new-ca.crt \
      --entrypoint bash "$image" -euo pipefail -c \
      'age -d -i "/keys/$1.txt" /archive/categories.dump.age | pg_restore --exit-on-error --clean --if-exists --no-owner --no-privileges --dbname="host=dep09-db dbname=restored_$1 user=postgres"; psql "host=dep09-db dbname=restored_$1 user=postgres" -Atc "SELECT payload FROM public.rotation_probe"' bash "$generation")"
    test "$restored" = 'synthetic retained result'
    echo "Verified restored $generation ciphertext and synthetic result."
done
if wrong_key_error="$(docker run --rm --network none --user "$uid" -v "$root/keys:/keys:ro" \
  -v "$root/archives/old:/archive:ro" --entrypoint age "$image" -d -i /keys/new.txt /archive/categories.dump.age 2>&1 >/dev/null)"; then
    echo 'New key unexpectedly opened old archive' >&2; exit 1
fi
grep -Eiq 'no identity matched|failed to decrypt' <<< "$wrong_key_error"
echo 'Old and new encrypted backups restored with corresponding offline identities; old ciphertext unchanged and new key rejected on old archive.'
