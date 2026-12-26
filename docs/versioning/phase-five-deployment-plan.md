# Phase five: offline deployment guard contract (BE-32)

The standalone `simulateReleaseDeployment(input, adapters)` is an offline fixture-driven state machine. It imports no network/client modules, reads no secrets or environment state, has no CLI and is not wired to a real deployment hook or release workflow. It **must not be treated as deployed implementation**. The existing full-SHA operational workflow remains unchanged.

## Inputs and evidence

- A stable `vMAJOR.MINOR.PATCH` or full 40-digit hexadecimal revision is mandatory. If both are supplied, resolution must agree. The resolver must report the exact revision on main, manifest revision and all three stable versions. A tag is accepted only with publication evidence and matching product version. Existing SHA-only bootstrap requires explicit `allowBootstrap: true`, and a tag cannot take that path.
- Re-resolve the same target after acquiring the shared `categories-test-deployment` lock, matching the group already used by the deployment workflow. A lease is a fixture object with the group and a release callback, released in a finally block. BE-34 must coordinate with this same lock contract before real integrations. A deterministic in-memory fixture implements a single lease and tests simulated recovery/deployment contention; it does not prove real cross-process/shared provider concurrency.
- The active revision and all three versions are re-read under the lease. Compatibility evidence binds the exact previous and selected revisions, including old-client verification; bootstrap is separately labeled by explicit evidence. Missing or contradictory evidence fails closed before backup/migration.
- Require a verified, uploaded, encrypted backup receipt bound to previous and target revisions. Migration must succeed at the target revision; partial and failed outcomes stop. Neither path calls the fixture hook.
- The fixture hook is invoked at most once. Ambiguous/throwing or contradictory/malformed accepted outcomes require read-only deployment reconciliation and never automatically retry. If reconciliation cannot identify the exact target and deployment receipt, outcome is `needs-reconciliation`. An exact revision is insufficient without readiness and the full tuple.
- Require the current ready API and actual embedded JS evidence to match revision and all three versions, and exact-revision two-player/SignalR/old-client recovery proof. SHA-only bootstrap has no old client.

The fixture report contains fixed stage/status labels, exact previous and target revisions/versions, bounded backup and deployment identifiers, migration count, hook count and injected start/finish timestamps. Raw error messages, URLs, hook credentials and arbitrary adapter payloads are omitted. A lock-release failure prevents simulated success.

## Verify

```sh
node --test tests/release-deploy-plan.test.mjs tests/render-deploy.test.mjs
```

Tests cover successful ordering, invalid and conflicting identity, publication and main ancestry, mutable target after lock, unavailable lock, incompatible pair, failed backup transfer, partial migration (zero hook), ambiguous hook (one call and reconciliation, never retry), wrong live revision, stale bundle, old client and lock release. These are deterministic simulations. The standard PR workflow continues to exercise existing Docker backup and deployment tests (including the encrypted backup fixture suite). The dedicated read-only CI verifies the pure and existing deploy mock tests; actual backup fixture evidence is the exact-head standard Deployment image and smoke checks job rather than duplicating Docker builds.

## Remaining implementation and acceptance

- BE-31 must establish the immutable release publication path. BE-34 must coordinate real shared deployment/recovery concurrency and compatibility evidence with BE-32. Existing lock naming was read from the repository; no new workflow concurrency or secrets were written.
- Integrate real tag resolution, trusted manifest, backup artifact transfer/validation, migration history, verified Render deployment status, real readiness, actual bundled JS identity and multiplayer/old-client smoke into the approved workflow. BE-09's bundle identity work is a separate PR; its actual verifier is not imported from the unmerged branch.
- Verify integration in a disposable service or separately approved test environment with real provider semantics. The fixture does not attest publication, a successful deploy, actual encrypted artifact retention, live Render state, or pilot readiness.

Do not launch a deployment, create a release/tag or add real adapters merely to execute this simulation.
