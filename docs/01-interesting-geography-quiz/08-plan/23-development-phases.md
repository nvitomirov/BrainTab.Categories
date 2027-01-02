# 23. Prototype development phases

| Order | Work | Phase check |
|---|---|---|
| 1. Rules | Confirm pilot settings, alphabet, limits, departure and return policy. Prepare verified examples by column and letter. | A typical and a disputed example each have a manually determinable outcome. |
| 2. Foundation | Set up React/Vite and the .NET solution, local PostgreSQL and Redis, migrations, seed data, and CI. | Builds, migration, and a basic API check pass from an empty environment. |
| 3. Domain | Model room and round, voter set, deadlines, normalization, scoring, per-cell results, and idempotent commands. | Deterministic domain tests pass with a controlled clock. |
| 4. Room | Anonymous session, create/join, validation, link sharing, manual code, lobby, and host permissions. | Two independent browsers see the same room. Refresh retains identity. |
| 5. Round | Start, entry deadline, private answers, save feedback, and transition to review. | At the round deadline, the server rejects a late edit even after a worker pause. |
| 6. Review and results | Votes, timeout, points, examples, ranking, and next round. | A mixed game produces expected 0/5/10/20 round results and cumulative standings and exactly one new round. |
| 7. Recovery | Reconnection and subscription, snapshot reconciliation, retry, host departure, and cleanup. | Two tabs, a lost command response, and an instance restart leave state consistent. |
| 8. Pilot | Staging, browser matrix, smoke test, load test, rollback rehearsal, and pilot with real players. | A report records results, measurement conditions, and publication decision. |

Develop business flows end to end. For each feature, connect the UI, API, rules, storage, visible events, and a test that follows the player's flow.

## Post-MVP production review

- [ ] Evaluate [worker polling](worker-polling.md) after the pilot. Compare production latency and database load against the baseline, reproduce delays in staging, and record whether to keep backoff, tune it, or add a wake-up signal. Include the measurement window, sample counts, results by replica count, and rationale in the decision.

[← Documentation index](../00-index.md)
