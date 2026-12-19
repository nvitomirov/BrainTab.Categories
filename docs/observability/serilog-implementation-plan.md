# Serilog implementation plan

**Status — Proposed.** This plan covers backend logging. The dependencies, configuration and Compose overlay below describe future work. See the [architecture](architecture.md), [logging guidelines](logging-guidelines.md) and [overall delivery plan](implementation-plan.md).

The first milestone is to explain a failed start-game request from one sanitized completion event. The second is to follow a committed game through publication attempts without counting retries as new games.

## Delivery sequence

| Step | Proposed branch | Deliverable | Engineering days |
|---|---|---|---|
| 1 | `feature/serilog-foundation` | Host, migration and console logging | 0.5 |
| 2 | `feature/http-request-logging` | [Safe HTTP completion events](http-request-logging-plan.md) | 1 |
| 3 | `feature/logging-correlation` | Request and background scopes | 0.5 |
| 4 | `feature/logging-error-handling` | Exception ownership and privacy regression suite | 1 |
| 5 | `feature/game-event-logging` | Committed business events | 1 |
| 6 | `feature/worker-logging` | Dispatch attempts and round expiration | 0.5–1 |
| 7 | `feature/local-seq-logging` | Optional local search | 0.5 |
| 8 | `feature/logging-otlp-export` | Collector and Loki integration | 0.5–1 |

Allow 5.5–6.5 engineering days for existing flows. Add pending events alongside the features that produce them. Apply privacy safeguards from the first commit. Step 4 extends coverage across components. Steps 7 and 8 can proceed independently once the core policy is tested.

## 1. Configure the host

Start in [Program.cs](../../src/BrainTab.Categories.Api/Program.cs). Put registration and policy in `Observability/Logging/` under the API project. Verify compatibility with the target framework and transitive dependencies before pinning versions.

| Candidate package | Role |
|---|---|
| `Serilog.AspNetCore` | Host integration and request logging |
| `Serilog.Settings.Configuration` | Read approved settings from configuration |
| `Serilog.Sinks.Console` and `Serilog.Formatting.Compact` | One compact JSON document per line |
| `Serilog.Enrichers.Environment` | Optional instance metadata when deployment configuration lacks it |
| `Serilog.Sinks.Seq` | Development search in step 7 |
| `Serilog.Sinks.OpenTelemetry` | OTLP log export in step 8 |

- Create a minimal console bootstrap logger before configuration and database setup. Cover the early `migrate` return. Replace bootstrap logging when the final host logger takes over. Avoid parallel default console providers.
- Keep defaults in `appsettings.json` and environment overrides in `appsettings.Development.json` and `appsettings.Production.json`. Keep secrets outside these files.
- Start at Information for application events and Warning for noisy framework categories. Permit targeted Debug in isolated development. Disable EF sensitive data logging and suppress unsafe request, SQL and exception output at the source.
- Preserve failure exit codes and flush within a bounded shutdown period. Avoid container log files. Limit stdout retention through the deployment runtime.

| Mode | Console | Seq | OTLP logs |
|---|---|---|---|
| Development | JSON | Explicit opt-in | Off by default |
| Automated tests | Captured output or in-memory sink | Off | Local receiver only |
| Staging and production | JSON | Off | Configured deployments only |
| Bootstrap and migration | Sanitized JSON | Off | Off |

**Test first.** Capture normal startup, missing migration configuration and migration failure. Assert valid JSON, one terminal event per operation, nonzero failure exit and no synthetic secrets on stdout or stderr. Detect duplicate provider registration.

## 2. Record HTTP completion

Follow the [HTTP request logging plan](http-request-logging-plan.md). Use dedicated middleware after routing to capture only approved properties. Cover authentication, endpoints and handled failures. Place exception handling inside the completion boundary so the event sees the final status.

Keep method, route template, status, duration, outcome and trace context. Use a fixed `unmatched` value for unknown routes. Adding a template while keeping the raw request path still leaks invitation codes. Inspect the rendered message and every property. Exclude query strings, headers, bodies, raw paths and client IPs. Suppress successful health checks. Track hub invocations separately from transport lifetime.

**Test first.** Exercise success, 400, 401, 403, unmatched 404, 409, 503, unexpected 500 and client cancellation. Assert one completion per included request, correct outcome and no URL markers. Preserve response contracts.

## 3. Correlate operations

See the [implemented fields and lifetime rules](logging-guidelines.md#correlation-and-enrichment) and the [decision on external correlation headers](logging-guidelines.md#when-to-introduce-x-correlation-id). No schema change is required for this step.

| Scope | Allowed context |
|---|---|
| Host | Service, environment, revision, instance and process role |
| HTTP | Server-generated request ID, active trace and span IDs, route template and method |
| Command | Validated command ID, registered command name, command outcome and internal room and round IDs when known |
| Worker | Worker name, outbox message ID, event type, attempt and fresh activity context |

Use `ILogger.BeginScope()` with named properties and enable `Enrich.FromLogContext()`. Keep direct Serilog calls in the host. Dispose scopes at each request, command and dispatch boundary. Derive trace identity from the active activity. Reject unvalidated identifiers.

Use the durable message ID across retries. Add [trace links](tracing.md) when persisted context becomes available. Preserve delivery of legacy messages.

**Test first.** Interleave requests for two rooms. Verify nested scope restoration, isolation, stable message identity across retries and no stale fields on the next poll.

## 4. Assign error ownership and enforce privacy

| Condition | Owner and action |
|---|---|
| Expected validation, authorization or conflict | Preserve the [application filter](../../src/BrainTab.Categories.Api/Filters/ApplicationRequestFilter.cs) response. Record a bounded reason at Debug or Information |
| Caller disconnect or normal shutdown | Record cancellation separately from server errors |
| Unexpected request failure | One handler owns sanitized error details. The completion event carries status and outcome only |
| Recoverable dispatch timeout | Dispatcher records Warning after persisting retry state |
| Unhandled worker failure | Worker emits one Error with safe context |
| Startup or migration failure | Outer host boundary emits one Fatal and preserves the failed exit |

Allowlist scalar fields, error codes and safe exception types. Avoid destructuring DTOs, entities, HTTP contexts or exceptions. Filter before fan-out. Never copy outbox payloads or `LastError` into logs.

**Test first.** Inject unique markers for all [excluded fields](logging-guidelines.md#privacy-checks) into URLs, session cookies, SQL failures, exceptions and nested properties. Inspect framework logs, rendered messages, scopes, serialized sinks and sink diagnostics. Assert each unexpected error has one diagnostic owner.

## 5. Log committed game outcomes

Use typed `ILogger<T>` and consider source-generated `[LoggerMessage]` methods for frequent events. Keep stable IDs and templates in the owning project. Keep Domain free of logging dependencies.

| Operation | Evidence required before success logging |
|---|---|
| Profile and session | Creation or renewal succeeded |
| Create or join room | A new room or membership was persisted |
| Start game | The game and first round committed with the outbox record |
| Review and scoring | A new transition or final result committed |
| SignalR publication | The send completed. Client receipt needs separate evidence |

Emit once at the boundary that distinguishes new writes from replays. If the handler receives identical results for both, instrument the persistence branch that knows the difference or return an explicit outcome. Exclude mocks from real business events. Process crashes can leave gaps in diagnostic logs. Use persisted records to verify correctness.

**Test first.** Cover success, validation rejection, concurrency conflict, rollback and duplicate submission. Assert one `GameStarted` for a new transition and none for replay or failed persistence.

## 6. Instrument workers

The [dispatcher](../../src/BrainTab.Categories.Infrastructure/Persistence/Outbox/OutboxDispatcher.cs) can return true after a timeout or invalid payload. Treat that value as work performed. Determine the outcome from the message state after commit.

| Outcome | Event | Safe details |
|---|---|---|
| Processed | `OutboxMessageDispatched` | Message ID, event type, attempt, age and duration |
| Scheduled retry | `OutboxRetryScheduled` | Message ID, attempt and next attempt UTC |
| Invalid message | `OutboxMessageInvalidated` | Message ID, attempt and bounded reason |
| Unexpected dispatch or commit failure | `OutboxDispatchFailed` | Stage, safe error code and known IDs |

Record worker start and graceful stop once. In the [expiration worker](../../src/BrainTab.Categories.Infrastructure/Persistence/Rounds/RoundExpirationWorker.cs), distinguish scan failures from individual transition failures. Measure deadline delay on committed transitions. Suppress idle polls at Information. Use [worker metrics](metrics-catalog.md#background-processing) for freshness and queue depth.

The [room lifecycle worker](../../src/BrainTab.Categories.Api/Realtime/RoomLifecycleWorker.cs) reports a failed connection sweep as a single `Diagnostic` with `workerName=RoomLifecycleWorker` and `errorCode=room_lifecycle_sweep_failed`. Delivery failures belong to `OutboxWorker`. The sanitized JSON retains `RoomLifecycle` as the event type alongside the message ID, attempt number and controlled error code. Verify these fields in the final console output and reject unknown values and sensitive payloads.

**Test first.** Use a controlled clock and publisher. Cover empty queue, timeout followed by success, invalid input, commit failure, restart, concurrent claims and shutdown. Match logged attempts and retry times to database records. A failed commit must never emit dispatch success.

## 7. Add optional Seq search

Create `compose.logging.yaml` with a development-only Seq service, loopback UI binding, restricted ingestion, persistent volume and retention limit. Verify license terms and configure authentication before enabling it. Supply ingestion credentials through local secrets. Use Compose service discovery from the API and a separate loopback address for the UI.

Once the overlay exists, run this command from the [Docker directory](../../docker/README.md).

```powershell
docker compose -f compose.yaml -f compose.logging.yaml up -d
```

Start a synthetic game and search by `eventName = 'GameStarted'`. Follow the internal room ID and then the outbox message ID. Verify the stored event shape before saving queries.

**Test first.** Validate merged Compose configuration and query the local receiver over HTTP. Stop Seq during synthetic requests. Confirm correct API responses and commits, bounded queues and new events after recovery.

## 8. Export logs through OTLP

Route sanitized events through one Serilog OTLP sink to the Collector and Loki. Map service, revision and environment consistently with traces. Preserve trace and span IDs as correlation fields. Keep per-room and per-command values outside indexed stream labels. Disable duplicate log export and stdout forwarding to the same backend.

Set queue, timeout, retry and shutdown limits. Monitor discarded events through an independent counter or restricted diagnostic channel. Avoid recursive sink failure logging. Test capacity before selecting production limits.

**Test first.** Capture a synthetic event at a local OTLP receiver. Assert resource mapping, trace correlation, redaction and one exported copy. Repeat with a slow receiver, connection failure and recovery. Query Loki by service and time window and verify linkage to a sampled trace.

## Release checklist

- [ ] Follow [repository TDD](../../AGENTS.md#plan-approval-and-test-driven-development) for each step. Capture events in memory for unit tests and inspect final serialization in integration tests.
- [ ] Run `dotnet test BrainTab.Categories.sln --configuration Release` and affected Compose smoke checks.
- [ ] Compare latency, memory and log volume under the same synthetic load with sinks disabled and enabled.
- [ ] Verify console-only operation, failure isolation, shutdown and restoration of export. Record dropped intervals using the [telemetry runbook](runbooks/README.md#telemetry).
- [ ] Rehearse rollback by disabling the faulty sink and redeploying with sanitized console output. Confirm game operations and worker progress recover. Keep privacy filters active.
