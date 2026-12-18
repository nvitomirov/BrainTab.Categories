# Isolated database recovery drill

Use this drill to verify a [deployment backup](render-supabase.md) before considering
[rollback](../versioning/rollback.md). It always destroys the restored database.
It cannot switch traffic, restore files or recover Supabase-managed schemas.

## Prepare a trusted workstation

Use PowerShell 7.4 or newer, Node.js 24, Git, GitHub CLI and a local Linux Docker
engine with enough memory for a 1 GiB PostgreSQL data directory in tmpfs. Use
encrypted local storage and protected swap. Keep the offline age identity and
artifact outside the checkout. Never put real identities or backups in CI.
Only restore artifacts from trusted runs. Database dumps can execute SQL.

1. Find the successful export step and its UTC start and end in GitHub Actions.
   Record the run ID, attempt, artifact ID and GitHub SHA-256 digest. Download
   the artifact ZIP into a private directory before its seven-day expiry.
2. Compare `Get-FileHash -Algorithm SHA256 $zip` with the digest before extracting
   the ZIP. Use a new private folder for the three backup files. Keep the
   identity in its original protected location.
3. Determine which backend was running **before** the export. Verify its full
   commit SHA against deployment history. The revision inside the ZIP describes
   the planned deployment. A matching migration list alone cannot identify a commit.

## Build the local images

From the repository root, set `$revision` to the verified previous commit.
Use a fresh source directory separate from the artifact and identity.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($revision -cnotmatch '^[a-f0-9]{40}$') { throw 'Expected a full revision' }
docker pull postgres:17-alpine
$helperId = git -c core.autocrlf=false archive --format=tar HEAD docker/backup scripts/backup-database.sh | docker build --quiet -f docker/backup/Dockerfile -
if ($helperId -cnotmatch '^sha256:[0-9a-f]{64}$') { throw 'Expected a local helper image ID' }
$source = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid()))).FullName
git archive --format=tar $revision src/BrainTab.Categories.Application src/BrainTab.Categories.Infrastructure src/BrainTab.Categories.Domain | tar -xf - -C $source
New-Item -ItemType Directory -Path "$source/docker" | Out-Null
Copy-Item -LiteralPath docker/recovery -Destination "$source/docker" -Recurse
docker build -f "$source/docker/recovery/Dockerfile" -t "categories-recovery:$revision" $source
```

Review the helper Dockerfile and build it from a trusted checkout. Keep the full
image ID printed by that build. The drill checks the ID against Docker before
mounting the key and uses that ID for both decryption steps. A tag or a test
environment variable cannot select a different image.

The probe links the selected backend's EF model. It never starts the web host,
background jobs or a migrator. Review the image build and use a trusted local
Docker context. Remove the temporary source directory after the build.

## Run and interpret the check

Set `$folder` to the extracted directory and `$identity` to the path of the
offline identity. Pass the key path only. The script accepts no database URL.

```powershell
node scripts/restore-database.mjs $folder $identity $revision $helperId
```

The script verifies the ciphertext checksum and export metadata, authenticates
the archive, checks the PostgreSQL major version and streams the decrypted
`public` schema into a fresh PostgreSQL 17 instance. Containers have no external
network, published ports or Docker logs. Only the decrypting helper sees the
identity, mounted read-only. The temporary server and probe share a Unix socket.

The drill applies [runtime grants](../../deploy/supabase/bootstrap.sql), checks
schema creation and migration-history permissions, and compares the complete
EF history with the selected backend. A read-only `categories_app` connection
queries participants, rooms and rounds. At least one application row must be
readable. Empty initial exports cannot demonstrate recovery of user data.

A zero exit code and JSON report confirm the checks and cleanup. On any failure,
stop and investigate the reported stage. Check the selected commit, source
major, available memory and application data. Never migrate a restored snapshot
to make a failed compatibility check pass.

On Ctrl+C (SIGINT) or SIGTERM, allow the script to finish cleanup. It exits
with code 130 or 143 respectively. Forced termination, a host crash or Docker
failure can prevent cleanup. If interrupted forcibly or cleanup fails, inspect
`docker ps -a --filter label=categories.drill` and
`docker volume ls --filter label=categories.drill`. Remove only resources with
the interrupted drill's unique name. Delete temporary downloads after verification.
Keep the original offline identity.

## Record the result

Record the artifact ID, target and tested revisions, latest applied migration,
UTC export window, UTC drill time, duration and cleanup result. Exclude keys,
file paths, credentials, SQL output and user data. The local recovery time
covers verification through the first successful application read. Account for
download, provisioning, reconciliation and cutover separately in an incident.

The export completion time is an upper bound on snapshot time. For an incident
at time T after export, use the interval from export start to T as a conservative
bound on potentially missing writes. Reconcile later writes against independent
records. The drill cannot establish an exact loss count or prove full data parity.

### DEP-04 verification on 2026-12-18

| Check | Observed result |
| --- | --- |
| Source | [GitHub Actions run 50339532047, attempt 1](https://github.com/nvitomirov/BrainTab.Categories/actions/runs/50339532047), artifact `17245753816` |
| Integrity | GitHub ZIP digest and ciphertext SHA-256 matched. The offline identity authenticated the archive. |
| Export window | 16:37:52–16:37:59 UTC, before deployment of `889664f804a2d62a1db721ec3d2abb013d3b6f7b` |
| Tested backend | `68984406b71a72514d4d50c3fa1a1b8562fddc3e` |
| Restored database | PostgreSQL 17, public schema, exact migration history through `20261215212208_RoomLifecycle` |
| Access | Runtime grants passed. The backend EF model read application data in read-only mode. |
| Local recovery | Started at 19:47:22 UTC. Verification through application read took 9.149 seconds with images and archive prepared. |
| Exposure | At drill start, the snapshot was approximately 3 h 9 min 23–30 s old. Later writes could be absent. No live writes were inspected or lost during this drill. |
| Cleanup | No drill containers or socket volumes remained. The active database was never contacted. |

## Synthetic verification

CI builds both helper images from the checkout and runs only generated fixtures.
Only the synthetic test harness reads `BRAINTAB_BACKUP_TEST_IMAGE`. To reproduce
locally with PostgreSQL 17 and the helper built above:

```powershell
$env:BRAINTAB_BACKUP_TEST_IMAGE = $helperId
docker build -f docker/recovery/Dockerfile -t categories-recovery:test .
node --test tests/database-backup.test.mjs
```
