# Release process

[Plan index](README.md) · [Workflow contracts](github-actions.md)

## Bootstrap v0.1.0

1. Inventory existing tags, releases and the deployed revision. Stop if `v0.1.0` already belongs to a different commit. Do not retrospectively label an old deployment.
2. Introduce the [canonical inputs](versioning-strategy.md) and version reporting through reviewed implementation PRs. Keep automatic publication disabled until all controls are in place.
3. Open one bootstrap release PR with all three values at `0.1.0`. Exempt this specific initial release from historical bump calculation. Summarize existing gameplay, scoring, session recovery and hosting in the initial changelog. Verify the actual migration list at this commit.
4. Review component ownership, compatibility and recovery instructions. Run the complete checks. Merge after approval, then verify the resulting main SHA and publish its annotated tag and GitHub Release.
5. From main, dispatch Deploy Categories with `release=v0.1.0` and `deploy_service=true` once tag support exists. Check the backup, migration result, Render revision, browser version and a two-player game. Record the result. If this deployment fails, keep the tag and follow [recovery](rollback.md).

The original v0.1.0 annotated tag and successful SHA-based test deployment
are reconciled in the [historical evidence appendix](releases/0.1.0.md#historical-evidence-reconciliation).
Do not repeat the deployment or move the existing tag to fill missing evidence.
A missing GitHub Release record needs explicit publication approval for the
same tag; the historical API/FE tuple and rollback compatibility have separate
unverified boundaries.\n\n## Normal release

```mermaid
flowchart TD
    A[Merge classified changes into main] --> B[Compute BE and FE impact since last tag]
    B --> C{Shipped change?}
    C -->|No| D[Keep current versions]
    C -->|Yes| E[Update one release PR]
    E --> F[Review versions, changelog and compatibility]
    F --> G[Merge and verify exact main commit]
    G --> H[Publish immutable tag and GitHub Release]
    H --> I[Operator selects release]
    I --> J[Verify pair and upload encrypted backup]
    J --> K[Migrate and deploy one Docker service]
    K --> L[Check versions, SignalR and game flow]
```

A new merge refreshes the open release PR from the same published baseline. Require a fresh review after its head changes. If main moves before merge, rerun impact calculation against the final contents. Block publication of a stale manifest. Never silently add unreleased changes to a tag.

Example release PR title: `chore(release): prepare v0.3.0`. Include a comparison link, source and target pairs, affected contracts, migration IDs, minimum compatible prior client, rollback target and test results. Keep approved manual changelog edits when regenerating sections. A typical entry follows.

```markdown
## [0.3.0] - YYYY-MM-DD

### Backend 0.2.0
- Added an optional results field.

### Frontend 0.2.1
- Fixed a label on the results screen.

### Compatibility and operations
- Previous clients can ignore the field. No new migration is required.
```

Replace the date with the actual UTC release date. Link the merged PRs and previous tag. Do not include secrets, room codes, player data or backup contents.

## Release versus deployment

Publishing records a tested pair. The operator still chooses when to deploy it. Several releases can accumulate before one deployment. Generate the migration and compatibility report against the **currently running** release, even when releases are skipped.

A single service replaces the API and static files together. Existing tabs can still use older JS, stored drafts and SignalR messages. Keep DTO additions optional, tolerate unknown fields, test reconnect and retain old endpoints during the compatibility window. If a reload is necessary, preserve recoverable drafts and ask the player to reload at a safe point. Avoid forcing a reload mid-round.

For a hotfix, branch from the affected tag when main contains unrelated work. Verify the fix against that line, merge it back into main and release only an approved main-reachable commit. If a separate maintenance line is necessary, design its publication policy first. Never tag unrelated main changes as a patch.
