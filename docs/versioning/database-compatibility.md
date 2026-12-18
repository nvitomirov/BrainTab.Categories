# Database compatibility and backup evidence

[Plan index](README.md) · [Recovery procedure](rollback.md)

EF Core migration IDs remain the authority for the database schema. A BE version can introduce zero or more migrations. FE versions never select a schema. Keep one versioned migration inventory per release and compare it with the actual `__EFMigrationsHistory` before rollout. Do not infer compatibility from a count alone.

## Deployment gates

1. Read current readiness, running revision, source release and applied IDs. A fresh database or a pre-versioning installation needs an explicit bootstrap record. Do not invent a previous SemVer value.
2. Compute all pending IDs against the target. Stop on history divergence, unknown migrations or an unreviewed destructive change. Review every intermediate migration when skipping releases.
3. Record whether the old backend can run on the new schema, whether old clients can reconnect and which release remains a safe rollback target. Rehearse the transition with disposable PostgreSQL using representative data.
4. Preserve [streamed encryption](../../scripts/backup-database.sh) and the existing [backup procedure](../deployment/render-supabase.md). Require a successful GitHub artifact upload before the permission bootstrap or schema change. An FE-only deployment keeps the same backup gate. A migration check with no pending IDs must be safe to repeat.
5. Apply permissions, EF migrations and final grants with the migration identity. Verify the expected IDs, application CRUD rights, read-only migration history and denial of schema creation. Run the application as `categories_app` with full TLS verification.

## Example compatibility window

For a field rename, add the new nullable column and accept both payload names. Backfill existing rows and keep writes compatible with old instances. Deploy readers that tolerate both shapes, then switch preferred reads. Test an old tab reconnecting and rehearse a rollback. Remove the old column and payload only after support ends and a compatible fallback is identified. Never rewrite a migration already applied to the hosted database.

## Backup metadata

Extend `backup-info.txt` and the workflow summary with the following values. Read source fields before deployment and target fields from the selected manifest. A pre-migration backup describes the source database, even if its filename includes the target release.

| Field | Source |
| --- | --- |
| Source product, BE, FE and SHA | Live health response and previous deployment record |
| Target product, BE, FE and SHA | Verified checkout and resolved tag |
| Applied and pending migrations | Database history and target inventory |
| UTC, environment, run ID and attempt | Actions context and export clock |
| Archive checksum and artifact ID | Encrypted output and upload result |

Keep only the encrypted public-schema dump, checksum and sanitized metadata in the short-lived artifact. Retain the current seven-day policy. The private age identity stays offline. No connection strings, user records or secret values belong in metadata. The dump excludes platform Auth, Storage and role passwords. Rehearse decryption and restore into an isolated database before relying on a backup for recovery.
