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
