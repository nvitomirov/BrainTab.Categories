# Rollback and failed releases

[Plan index](README.md) · [Database gates](database-compatibility.md)

The rollback unit is a previously tested **product release**. Even an FE-only regression requires deploying a complete pair. To keep a newer backend, publish a forward fix with a new FE version.

| Failure | Response |
| --- | --- |
| Invalid manifest or failed verification | Stop before tagging or deploying. Correct the candidate and repeat checks. |
| Tag exists and release creation failed | Resume publication only if the tag points to the verified SHA. |
| Backup export, encryption or upload failed | Stop before any database change. Repair the failure and repeat the backup. |
| Migration failed | Stop the rollout. Inspect history and committed changes. Use a reviewed corrective migration if needed. |
| Render failed to build or become ready | Identify the actual serving revision before retrying. Check compatibility with any migrations already applied. |
| Smoke test failed after traffic switched | Record the failing SHA and symptom. Restore the previous compatible pair or publish a forward fix. |

## Operator procedure

1. Pause competing releases and acquire the deployment lock. Record the active revision, schema, affected rooms and deployment IDs without including user data in public logs.
2. Select the last known good deployment from the environment history. Resolve its immutable tag and verify both component versions. Check the schema compatibility report and all later migrations. Block rollback if the older backend cannot read current data safely.
3. Run the proposed rollback workflow in `categories-test`. Use trusted orchestration from main and the approved previous source SHA. Skip EF migration execution, permission changes and schema downgrades. Never move a tag or silently restore an old database.
4. Wait for readiness and the expected revision and versions. Verify room creation, an existing session reconnect, scoring and a new round. Check error rates and record the recovery result.
5. For data corruption, isolate writes and preserve the current state first. Run the [isolated database recovery drill](../deployment/database-recovery.md) to validate the backup and compatible backend. The drill discards its database. Provision a separate recovery target for any actual cutover. Reapply grants, verify access, compare writes since the snapshot and reconcile finalized results before authorizing the switch. Record the recovery decision and data loss assessment.

The first release may have no compatible tagged predecessor. Before deploying it, record the existing verified SHA, its migration history and the manual fallback steps from the [Render runbook](../deployment/render-supabase.md). If compatibility cannot be demonstrated, fix forward.


## Partial-migration recovery rehearsal (DEP-07)

The deployment job runs the migration and permission step before any Render trigger, with
`set -euo pipefail` and no failure override. A migration error stops the job before the
later deploy step; check the Actions step results and the actual serving SHA rather than
assuming the candidate reached Render. Do not rerun the rollout blindly.

Use disposable PostgreSQL only for the automated rehearsal:

```sh
dotnet test tests/BrainTab.Categories.IntegrationTests --configuration Release --filter FullyQualifiedName~PartialMigrationRecoveryTests
```

The test starts at `20261218000000_ShortenCategoryReview`, writes a synthetic finalized
round, commits `20261221100341_AddRoomGameLanguage`, and introduces a disposable
conflicting table before attempting `20261221133312_GameLanguageCatalog`.
A genuine PostgreSQL duplicate-table error must leave exactly the previously committed
migration IDs and the saved result unchanged. It confirms that the failed migration
rolled back its added room column. This models an interruption **between independently
committed steps**, not a claim about transaction boundaries in every EF provider or one
deployment invocation.

The test then checks the prior SQL read and insert shape with the restricted application
role; it rolls the insert back. It removes the synthetic cause by renaming the conflicting
table and running the actual remaining migrations **forward**, removes only the empty
test marker, reapplies the permission bootstrap, verifies permissions and exact migration
history, checks the saved score again, and starts a new game via the current backend.
The test emits the elapsed time from the induced failure through the recovered game start;
that measurement is for disposable CI only, not a hosted recovery-time guarantee.

The old SQL shape probe is not an old API binary test. The dedicated `Partial migration
recovery` PR workflow publishes the immutable historical deployment
`889664f804a2d62a1db721ec3d2abb013d3b6f7b` (the source at the start of this migration
sequence), passes its DLL via `DEP07_PREVIOUS_API`, and starts it on loopback with the
restricted role after the failed migration. It requires readiness with that revision,
profile creation, room creation and room read before the forward repair. The ordinary
integration test explicitly reports when that optional binary check was not run. The
existing mixed-version gate separately verifies the published previous release on the
fully migrated candidate database; it does not by itself prove compatibility at an
interrupted schema. For a real incident use the actual previously serving release
against a clone at the exact intermediate schema before authorizing continued writes.
If compatibility is missing, pending, or fails, stop writes.

For an actual incident:

1. Stop competing deployment and migration jobs. Confirm the failed step, that the deploy
   trigger was skipped, and which revision actually serves requests. Preserve an encrypted
   backup of the current partial state.
2. Query `__EFMigrationsHistory` read-only, compare the exact IDs and affected schema
   objects with the trusted migration source, and identify any partial or out-of-band changes.
   Never edit the history table to make it look complete.
3. Freeze writes if the old API's reads or writes are incompatible or uncertain, finalized
   scores differ, permissions drift, or a migration changes a contract the previous API
   depends on. Preserve user data and the current schema before further action.
4. Diagnose the failed migration using sanitized logs and review a forward-only repair.
   Rehearse it on a disposable clone; do not blindly rename a real object, drop existing
   data, run EF Down, or restore the earlier snapshot over newer writes.
5. Once the exact history, permission audit, result integrity, readiness, and fresh-game
   checks pass, authorize a new verified deployment. Record start/end UTC, last committed
   and failed IDs, serving and candidate SHAs, write-freeze decision, measured recovery
   duration, scope of verification, and any unresolved gaps.
