# Credential and certificate rotation (DEP-09)

[Deployment runbook](render-supabase.md) · [Database recovery](database-recovery.md) · [Rollback](../versioning/rollback.md)

Rotate only during an explicitly authorized maintenance window. Keep the deployment
lock held and use separate, approved test and production changes; no values, passwords,
hook URLs, private keys or player data belong in tickets, logs, or repository history.

## Configuration inventory

| Logical owner | Location | Setting names / dependencies |
| --- | --- | --- |
| Database administrator | Supabase migration identity | migration role credentials; GitHub environment secrets `SUPABASE_MIGRATION_CONNECTION`, `SUPABASE_MIGRATION_PASSWORD`, `SUPABASE_PG_CONNECTION`; the Npgsql and libpq strings describe the same approved target and identity. |
| Database administrator and service owner | Supabase restricted application role, Render service environment | `BRAINTAB_POSTGRESQL`, `BRAINTAB_POSTGRES_PASSWORD`; do not substitute the migration password. |
| Deployment owner | GitHub environment | `SUPABASE_EXPECTED_PROJECT_REF`, `SUPABASE_EXPECTED_POOLER_HOST`; verify target identity before touching its schema. |
| Deployment owner and service owner | GitHub environment and Render Dockerfile | optional `SUPABASE_CA_CERT`, `Root Certificate` path in runtime connection, reviewed `ADD --checksum` pin in `docker/render/Dockerfile` and trusted CA source. Both clients retain full hostname and chain verification. |
| Service owner and CI owner | Render hook, GitHub environment | `RENDER_DEPLOY_HOOK_URL` (secret; only the authorized deployment workflow may invoke it). |
| Backup recovery owner | GitHub environment variable and offline custody | `BACKUP_AGE_RECIPIENT` (public recipient only); corresponding private recovery identity remains offline. Preserve earlier identities until every archive using them expires (currently seven days) or has been securely replaced under an approved recovery policy. |
| CI owner | GitHub environment variable | optional `SUPABASE_POSTGRES_IMAGE` for the compatible client version. |

The owner roles above are responsibilities, not named people or automatic authorization.

## Staged order and acceptance

1. Stop competing deploys; record current exact commit, target, applied migration IDs,
   backup artifact and configuration revision identifiers without recording values.
   Verify a restorable encrypted backup and custody of its matching offline identity.
2. Obtain the replacement CA through the provider's trusted channel. Review its chain,
   expected DNS name and SHA-256 pin independently. Prepare the CI CA and the runtime
   image together. Reject a bad hostname, wrong root or stale digest. Do not turn off
   TLS verification to regain access.
3. Prepare the replacement migration and runtime credentials separately. Prefer overlap
   or a provider-supported staged identity for each role where available. A single
   PostgreSQL role password has no built-in overlap: plan downtime and the authorized
   restoration procedure before changing it. Keep the previous working configuration
   available offline until acceptance, subject to any emergency compromise constraints.
4. Confirm access using the new migration identity via both clients, with target
   validation and full TLS. Verify permission bootstrap and runtime CRUD/history-read
   limits using the new application connection. Validate the new image checksum and
   readiness with the intended release SHA. Do not infer readiness from successful
   login alone.
5. If a hook replacement is required, update the authorized CI secret only after
   verifying the target identity. The next explicitly approved release must confirm
   the exact service and SHA through readiness and smoke. Never log or probe the secret
   hook outside the approved workflow.
6. Generate the new offline age identity securely. Record only its public recipient
   and custody reference; create and restore a synthetic archive with the new identity
   before switching the public recipient. Independently verify an earlier archive
   with its prior identity. Keep that identity until the last corresponding archive
   has expired, even when a new recipient is active.
7. Confirm exact migration history, correct permission audit, fresh gameplay, backup
   restore, and readiness before revoking previous configuration. If any check fails,
   freeze writes where required and apply the planned rollback to the verified previous
   credentials/image trust configuration; do not roll back schema. A revoked or
   compromised secret must not be reused. Stop and escalate if restoring prior trust is
   no longer safe or possible.

## Isolated rehearsal

Run from a clean repository checkout on a Linux Docker host with OpenSSL:

```sh
dotnet publish tests/credential-rotation-probe/RotationProbe.csproj -c Release -o /tmp/dep09-probe
DEP09_NPGSQL_PUBLISH=/tmp/dep09-probe bash scripts/test-credential-rotation.sh
```

The dedicated PR workflow builds the actual backup helper, generates two disposable
CA/server certificates and role passwords, isolates PostgreSQL on a private Docker
network without host port bindings, and verifies successful and failing libpq and
Npgsql full-verification connections plus transactional writes and restricted runtime
migration-history/DDL access on synthetic tables. It verifies the SHA-256 pin separately, changes both
passwords and trust, returns to the previous configuration, reapplies the new
configuration, then decrypts/restores archives with matching synthetic offline
identities. It checks that the old archive bytes are unchanged and that the new
identity cannot decrypt the old archive. Cleanup removes only that invocation's
container, network, image and temporary files.

This does not rotate a live secret, contact Supabase/Render, test the provider CA
download or prove a production Docker build, hosted Npgsql connection, hook acceptance,
or real offline key custody. Those checks are required for the approved deployment
and are not inferred from CI. Never use the test identities or certificates outside
the disposable rehearsal.

Record the exact checked SHA, workflow link, pass/fail of each negative and positive
probe, start/end UTC, any untested production steps, and explicit approval before
changing a hosted configuration.
