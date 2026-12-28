# Implementation and acceptance checklist

[Plan index](README.md) · [Workflow design](github-actions.md)

Phases 0 and 1 cover the design and local version tooling. Implement later phases in reviewed PRs. For each behavior, first observe the expected test failure, then implement the smallest change and rerun the relevant suite. Use disposable databases and fake deployment endpoints in PRs.

## Phase 0 — Design

- [x] Define independent component versions, one product tag, the release process and rollback policy.
- [x] Document the current single-service boundary and the planned automation.

## Phase 1 — Version inputs and calculation (P0)

- [x] Add the bootstrap manifest, BE file, FE lockfile checks and strict parser. Test invalid, missing, duplicate and inconsistent inputs.
- [x] Turn every [example row](versioning-strategy.md) into a fixture. Test multiple fixes, mixed impacts, breaking changes before and after 1.0, documentation-only changes, reverts, multi-digit ordering and explicit 1.0 approval.
- [x] Confirm repeated preparation produces an identical diff. An unchanged component keeps its previous number.

## Phase 2 — Build and diagnostics (P0)

- [x] Wire MSBuild, Vite and Docker contexts. Test a clean checkout, a local untagged build and the release image without Git metadata.
- [x] Check health response compatibility, structured logs and UI version information. Fail a deliberate mismatch between the browser bundle and API manifest.
- [x] Extend the 512 MB [image test](../../scripts/test-render-image.mjs) to assert the full version tuple before and after restart.

See [phase-two build identity acceptance](phase-two-evidence.md) for the dedicated local and archived-image proof; the acceptance checks passed for [PR #125](https://github.com/nvitomirov/BrainTab.Categories/pull/125) head `b9a8bc830a303fcd17d1530ecef6e0f2a99253f1` (GitHub's tested PR merge candidate `d84a7dcdba87b9570fd6b40b4b4fcc32cd7ca22b`, not a published release). [Dedicated build diagnostics](https://github.com/nvitomirov/BrainTab.Categories/actions/runs/52023270087) confirmed the clean local FE and BE revision, safe structured logging (2/2 focused .NET tests), unknown revision in a no-Git archive without an explicit revision (1/1), exact archive image, stale JS rejection, browser About versions, and the full `0.1.0` product/BE/FE tuple and health/log identity before and after restart with a 512 MiB limit. [Frontend CI](https://github.com/nvitomirov/BrainTab.Categories/actions/runs/52023270148) and [standard PR checks](https://github.com/nvitomirov/BrainTab.Categories/actions/runs/52023270333) passed, including the existing image restart and previous API/client compatibility checks. This records isolated test evidence only; no tag, release, or deployment was performed. Revalidate applicable checks on subsequent commits.

## Phase 3 — PR validation (P0)

- [ ] Validate titles, change ownership and impact trailers. Test edited titles, mixed paths, missing impact, untrusted input and release bot exemptions.
- [ ] Confirm branch rules require the relevant checks and a fork PR cannot access environment secrets.

## Phase 4 — Release automation (P0)

- [ ] Prototype Release Please against fixture history and record the tool decision. Check independent bumps, one product tag and no extra package releases.
- [ ] Test a single updatable release PR, concurrent merges, outdated approval, manual notes, orphan tag recovery and rejection of a conflicting SHA.
- [ ] Verify actual GitHub trigger behavior and permissions in a test repository before enabling publication.

## Phase 5 — Joint deployment (P0)

- [ ] Add tag resolution, SHA validation, compatibility evidence and backup metadata. Retain the SHA-only bootstrap path.
- [ ] Simulate a failed upload, partial migration, hook timeout, wrong live SHA, stale FE bundle and concurrent rollback. Assert no hook is called after a failed gate.
- [ ] Run [backup tests](../../tests/database-backup.test.mjs) and [hook tests](../../tests/render-deploy.test.mjs). Rehearse a mixed-version client reconnect against the upgraded server.

## Phase 6 — First release (P0)

- [ ] Follow the [bootstrap procedure](release-process.md). Check that the published tag resolves to the verified commit and all three versions are 0.1.0.
- [ ] Confirm a real encrypted artifact, a successful deploy hook, one live Render service, matching health and FE versions, and a two-player smoke test.
- [ ] Save evidence and a compatible fallback. Confirm a subsequent FE-only fixture yields product v0.1.1, BE 0.1.0 and FE 0.1.1.

## Phase 7 — Recovery automation (P1)

- [ ] Rehearse [rollback](rollback.md) with compatible and incompatible schemas. Confirm no migration runs and old tabs can recover.
- [ ] Exercise offline decryption and restore on an isolated target. Record recovery time and potential data loss.

## Phase 8 — Prerelease and production (P2)

- [ ] Test prerelease ordering, promotion, independent environment approvals and isolation of credentials.
- [ ] Review the 1.0 criteria before authorizing a stable release. Keep one Docker service until an explicit architecture change.
