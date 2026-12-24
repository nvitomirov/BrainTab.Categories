# Delivery and verification plan

Deliver the foundation in phases 0–5. Attach game and client measurements to real functionality as it becomes available. Phase 0 is this documentation package. Later phases require separate implementation work.

| Phase | Priority | Proposed branch | Scope and acceptance check | Days |
|---|---|---|---|---|
| 0 | P0 | `docs/observability-architecture` | Review architecture, measurement definitions, links and incident procedures | 0.5 |
| 1 | P0 | [Serilog steps 1–4](serilog-implementation-plan.md) | Capture startup and HTTP events. Prove correlation, single emission and redaction on success and failure | 3 |
| 2 | P0 | `feature/health-checks` | Add probes and Compose integration. Verify database loss, recovery, mock mode and legacy compatibility | 0.5–1 |
| 3 | P0 | `feature/opentelemetry-instrumentation` | [In-process signals](metrics-catalog.md#in-process-api-measurements) registered. Check [trace shape and privacy](tracing.md#current-api-spans) in memory. Optional export belongs to BE-14. | 1–2 |
| 4 | P0 | `feature/local-monitoring-stack` | [Run local monitoring](../../docker/README.md#optional-local-monitoring) and [verify synthetic OTLP signals](../../scripts/smoke-observability.mjs) through Grafana. Application export belongs to BE-14 and PostgreSQL monitoring to OBS-07 | 1–2 |
| 5 | P0 | `feature/worker-observability` | Measure lag, retries and freshness. Link outbox attempts across restart and test legacy records | 1–2 |
| 6 | P1 | `feature/game-telemetry` | Instrument real commands and SignalR. Verify rejection handling, idempotency and phase counts | 1–2 |
| 7 | P1 | `feature/frontend-monitoring` | Connect [FE-05B client diagnostics and FE-09 ingestion](../01-interesting-geography-quiz/08-plan/frontend-localization-and-monitoring.md) to the monitoring stack. Verify bounded reporting and correlation. The P0 local foundation ships separately before review. | 1–2 |
| 8 | P1 | `feature/monitoring-dashboards` | Provision six dashboards and pilot indicators. Compare queries with known synthetic counts | 1–2 |
| 9 | P1 | `feature/alerting-and-recovery` | Exercise alerts, failure isolation, recovery and runbooks under load | 1–2 |

Budget 5.5–6.5 engineering days for the complete [logging workstream](serilog-implementation-plan.md), including tests. Phase 1 covers its first four steps. Schedule business events with phase 6, worker events with phase 5, optional Seq and application export with BE-14 after phase 4. These estimates overlap. Re-estimate the combined rollout after the first integration trial. Estimate unfinished game features separately.

Exercise the registered workers with PostgreSQL and controlled publishers. Verify the database-free host starts without worker activity. Keep game publication configuration independent of sink availability.

## Test strategy

Follow the [repository TDD rules](../../AGENTS.md#plan-approval-and-test-driven-development). For each new behavior, first demonstrate a failure for the intended reason. Implement the minimum passing change and rerun affected suites before and after refactoring. Establish characterization coverage before behavior-preserving changes.

| Layer | Evidence |
|---|---|
| Unit | Capture structured fields, spans and meter samples. Use fake time for deadlines, retries and idle polls. Verify cancellations and expected rejections stay separate from errors |
| API | Exercise 200 and 503 probes, missing required configuration, startup, legacy response and HTTP correlation |
| PostgreSQL integration | Validate rollback, old and new outbox metadata, restart, repeat delivery, backlog age, worker progress and exactly one review transition |
| Web | Use Vitest with synthetic errors, failed renewal, reconnect, stale snapshots, missing acknowledgements and disabled reporting |
| Privacy | Inject marker values into bodies, URLs, headers and exception paths. Inspect every exported signal and console output |
| Infrastructure | Validate merged Compose configuration. Query Prometheus, Loki, Tempo and Grafana over HTTP. Simulate missing Collector, slow export and recovery |
| Release | Repeat baseline, spike, stress, soak and reconnect trials in isolated staging. Record sample sizes, overhead with export enabled and disabled, notification firing and resolution |

Run the backend suite with `dotnet test BrainTab.Categories.sln --configuration Release`. In `src/BrainTab.Categories.Web`, run `npm test` and `npm run build` for client changes. Add configuration checks and a disposable monitoring smoke test to CI as the relevant files land. Use CLI and HTTP checks for provisioning. Keep real-device experience measurements as a separate pilot activity.

## Proposed definition of done for future features

Apply relevant items during review. Adoption into repository-wide instructions is a separate decision.

- [ ] Document meaningful events, their severity and sanitized fields.
- [ ] Link requests, commands and asynchronous attempts where applicable.
- [ ] Measure outcomes and duration with bounded dimensions.
- [ ] Define expected rejection, retry, timeout and failure behavior.
- [ ] Verify telemetry loss cannot change game correctness.
- [ ] Test redaction and instrument behavior.
- [ ] Update the metrics catalog and dashboard queries.
- [ ] For operationally critical changes, exercise an alarm and its recovery procedure.

### Pull request monitoring smoke

Run `node scripts/smoke-observability.mjs --ci` on a disposable Docker runner. Validate both Compose files together without printing the configuration. Start only monitoring services on random loopback ports in a unique project. Verify all three signals through Grafana, then stop that project's Tempo and require a trace-specific failure on a new sample. A failure in another signal fails the job. The script removes its project volumes on success or error. The hosted runner is disposable on hard timeout. The workflow retains only a bounded status label in the job summary, never raw responses or Compose logs.
