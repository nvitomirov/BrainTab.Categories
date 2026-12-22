# Categories observability plan

**Status — Partial implementation.** The API exposes health probes. The [optional local monitoring stack](../../docker/README.md#optional-local-monitoring) accepts synthetic telemetry and provisions three Grafana data sources. Application export, dashboards and alarms are planned.

Start with one question when a player reports a frozen round. Did the server finish the transition, did the outbox publish the event, and did the client apply the new state? Each stage needs its own evidence. A successful HTTP response alone cannot answer all three questions.

| Document | Use it to |
|---|---|
| [Architecture decision](architecture.md) | Choose signal storage, configure the host and define health checks |
| [Logging guidelines](logging-guidelines.md) | Select events, fields, severity and privacy controls |
| [HTTP request logging plan](http-request-logging-plan.md) | Define safe request completion events and phase 2 acceptance tests |
| [Serilog implementation plan](serilog-implementation-plan.md) | Deliver structured logging in eight tested steps, from startup to Seq and OTLP |
| [Tracing](tracing.md) | Follow a command through PostgreSQL, the outbox and SignalR |
| [Metrics catalog](metrics-catalog.md) | Define instruments, dimensions and dashboard queries |
| [Service level objectives](service-level-objectives.md) | Evaluate pilot results and configure actionable alerts |
| [Incident runbooks](runbooks/README.md) | Investigate failures and verify recovery |
| [Delivery plan](implementation-plan.md) | Sequence pull requests, tests and acceptance checks |

## Baseline at the time of design

- The [API host](../../src/BrainTab.Categories.Api/Program.cs) serves personalized room snapshots from PostgreSQL. `GET /api/health` reports process liveness. Render uses `GET /api/health/ready` to check PostgreSQL and migrations. SignalR currently supports [room subscriptions](../../src/BrainTab.Categories.Api/Realtime/GameHub.cs).
- [Compose](../../docker/compose.yaml) waits for PostgreSQL and successful migrations before starting the API. Web waits for API readiness. See the [health contract](architecture.md#health-contract) for the three probes.
- With PostgreSQL configured, the API registers the [round expiration worker](../../src/BrainTab.Categories.Infrastructure/Persistence/Rounds/RoundExpirationWorker.cs) and the [outbox worker](../../src/BrainTab.Categories.Infrastructure/Persistence/Outbox/OutboxWorker.cs). Both already log failures. The [dispatcher](../../src/BrainTab.Categories.Infrastructure/Persistence/Outbox/OutboxDispatcher.cs) handles timeouts and invalid messages internally, so the worker's exception log misses those outcomes.
- The [React client](../../src/BrainTab.Categories.Web/src/App.tsx) has session and profile flows. Full live delivery measurements depend on future client integration.
- Central export, correlated application traces, game metrics, provisioned dashboards and alert routing are planned.

The [load and recovery plan](../01-interesting-geography-quiz/08-plan/26-load-and-recovery.md) defines the pilot targets. The [release and rollback plan](../01-interesting-geography-quiz/08-plan/27-release-and-rollback.md) governs deployment decisions. Keep those documents and the measurement definitions here aligned.
