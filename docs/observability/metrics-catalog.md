# Metrics catalog and dashboards

Names below are proposed Prometheus series after export. Verify actual names and units against the scrape output before provisioning dashboards. Use seconds for durations, bytes for memory and Unix seconds for timestamps. Counters increase until process restart. Gauges describe current state. Histograms capture distributions.

## In-process API measurements

[HostTelemetry](../../src/BrainTab.Categories.Api/Observability/HostTelemetry.cs) registers the following .NET meters with OpenTelemetry. These are instrument names before export. No network exporter is enabled.

| Meter | Instrument | Unit and dimensions |
|---|---|---|
| `System.Runtime` | Built-in .NET 10 runtime instruments, including `dotnet.process.memory.working_set` | Working set in bytes (`By`). The runtime also reports GC, CPU, thread pool and exception measurements. |
| `Microsoft.AspNetCore.Hosting` | `http.server.request.duration`, `http.server.active_requests` | Duration in seconds (`s`) and active requests. Keep only method, route template and response status where available. |
| `Npgsql` | `db.client.operation.duration` | Seconds (`s`) per driver command. Drop the pool name and other connection details. Use histogram count for volume. |
| `BrainTab.Categories.Workers` | `worker_enabled`, `worker_poll_status`, `worker_stalled`, `worker_last_success_timestamp_seconds` | One series per worker and instance. The timestamp uses Unix seconds (`s`). |

The API shares `service.name`, `service.instance.id`, `deployment.environment.name` and `service.version` across metrics and traces. The version uses the validated build revision or `unknown`. The instance ID matches the process ID assigned by [host logging](../../src/BrainTab.Categories.Api/Observability/Logging/HostLogging.cs).

Use an isolated API instance with `Observability__Traffic=synthetic` for load tests. The `braintab.traffic` resource attribute defaults to `live` with a configured database. Without a configured database it is always `mock`. Request headers cannot select a workload. Aggregate metrics remain independent of trace sampling.

## Game and real-time signals

| Series | Type | Measurement |
|---|---|---|
| `game_commands_total` | Counter | One completed command attempt by command and outcome |
| `game_commands_rejected_total` | Derived counter | Rejected subset of command totals, grouped by bounded reason |
| `game_command_duration_seconds` | Histogram | From command entry through completion, including persistence |
| `game_sessions_created_total`, `game_rooms_created_total` | Counters | Successful creations |
| `game_rooms_active` | Gauge | Persisted open rooms by phase |
| `game_players_connected` | Gauge | Distinct connected participants when presence is available |
| `game_games_started_total`, `game_games_completed_total`, `game_games_abandoned_total` | Counters | Committed game transitions |
| `game_rounds_completed_total` | Counter | Finalized rounds |
| `game_round_transition_delay_seconds` | Histogram | Delay from EndsAt to committed review start, clamped at zero |
| `signalr_connections_active` | Gauge | Open transports per instance |
| `signalr_connections_total` | Counter | Opens and closes by action |
| `signalr_hub_duration_seconds` | Histogram | Invocation duration by method and outcome |
| `signalr_subscriptions_total`, `game_resync_total` | Counters | Subscription and snapshot recovery attempts by outcome |
| `game_reconnects_total` | Counter | One terminal outcome per reconnect episode |
| `game_event_propagation_seconds` | Histogram | Event creation to client receipt with validated timing |
| `web_load_seconds`, `web_lobby_display_seconds` | Histograms | Navigation to application ready and invitation to visible lobby |
| `web_errors_total` | Counter | Script, render, API and session failures by category |

## Background processing

| Series | Type | Measurement |
|---|---|---|
| `round_expiration_pending` | Gauge | Overdue rounds still waiting for review |
| `round_expiration_oldest_age_seconds` | Gauge | Age since the earliest outstanding deadline |
| `round_expiration_failures_total` | Counter | Failed scans and transitions by stage |
| `outbox_pending_messages` | Gauge | Unpublished rows including scheduled retries |
| `outbox_oldest_message_age_seconds` | Gauge | Time since creation of the oldest unpublished row at the last sample |
| `outbox_backlog_sample_available` | Gauge | 1 after a successful independent sample; 0 before first success or after a failed sample |
| `outbox_dispatch_duration_seconds` | Histogram | One publication attempt by outcome |
| `outbox_retries_total` | Counter | Persisted retry schedules |
| `worker_last_success_timestamp_seconds` | Gauge | Last successful poll, including empty polls, per enabled worker and instance |
| `worker_enabled` | Gauge | 1 for a started worker, 0 when disabled |
| `worker_poll_status` | Gauge | 0 disabled, 1 starting, 2 idle (empty), 3 active (row found), 4 failed |
| `worker_stalled` | Gauge | 1 when the [poll deadline](service-level-objectives.md#worker-freshness) has passed, otherwise 0 |

The API registers the four observable gauges with the shared OpenTelemetry provider. The only point attribute is `worker`, with values `OutboxWorker`, `RoundExpirationWorker` and `RoomLifecycleWorker`. The local Collector maps the resource attribute `service.instance.id` to Prometheus `instance`. Keep replicas separate. The local smoke test exercises this mapping with synthetic OTLP data.

Each completed candidate query updates the Unix timestamp in seconds, even if it found no unlocked rows. Before the first success the timestamp is absent. A failed scan or an Outbox dispatcher with no handlers leaves it unchanged. Subsequent publication, transaction or transition failures do not undo a successful read. A single sweep may read several rows and finish with an empty result. Poll status describes the last check, while the stall gauge also detects a loop that never returns.

Query shared backlog and room totals once per collection interval using a designated reporter or deduplicate replica readings. Never sum identical database snapshots. Report zero age for an empty queue. Report unavailable data on query failure. Track fresh polls separately from successful deliveries because a polling worker can still accumulate a backlog.

## Dashboard inventory

| Grafana dashboard | Panels and data sources |
|---|---|
| System Overview | External availability, readiness, process CPU, memory, GC pauses, thread pool queue, export failures and dropped telemetry |
| Game Overview | Active rooms by phase, players, sessions, starts, completions, abandonment, round delays and client experience |
| API Performance | HTTP request rate, active requests, 4xx and 5xx, command outcomes, p50/p95/p99, frontend failures and trace links |
| Real-time Communication | Connections, churn, subscriptions, reconnect success, hub duration, resync and propagation |
| Database Performance | PostgreSQL availability, CPU from host/container monitoring, database size, active sessions, pool use from Npgsql, slow queries, transaction duration, rollbacks, lock waits and deadlocks |
| Background Processing | Worker freshness, pending counts, oldest ages, retries, throughput and dispatch duration |

Use built-in runtime and server instruments where available. Collect database statistics with the exporter, application pool measurements in the API and probe results from an independent checker. Add Redis latency when deployed. Never include raw SQL in dashboard labels.

## Aggregation

Use bounded dimensions such as environment, service, operation, route template, phase and outcome. Separate synthetic, mock and live datasets. Never group by user, connection, command, event, room or round ID. Choose histogram buckets around 0.5, 2, 3 and 5 seconds. Aggregate buckets across instances before calculating percentiles.

Example p95 by command for classic histograms in a live-only dataset

```promql
histogram_quantile(
  0.95,
  sum by (le, command) (rate(game_command_duration_seconds_bucket[10m]))
)
```

Show traffic volume alongside percentiles. Annotate releases. Display missing samples separately from zero and link each alert to its [runbook](runbooks/README.md).


## Implemented worker latency dashboard

The `BrainTab.Categories.Game` meter records command duration by bounded command and outcome, committed round-transition delay without identifiers, and Outbox dispatch duration by outcome. Observable gauges publish pending counts and oldest ages; empty queues report zero, while failed polls retain the last successful snapshot rather than inventing a zero.

The Outbox backlog aggregate runs in an independent read-only worker, immediately and then five seconds after each completed sample (three-second cancellation budget, no overlapping reads). It uses a fresh database scope per sample, includes pending scheduled retries, and excludes processed and invalid rows. On sample failure the last known count and age remain intact, but `outbox_backlog_sample_available` becomes zero and a bounded `OutboxBacklogSampleFailed` event is logged. Treat those values as stale until availability returns to one. This sampler does not update dispatch poll health or block the claim path.

Successful sanitized `OutboxMessageDispatched` logs now also include `transactionOpenMs` (connection acquisition/open plus transaction begin, not isolated pool wait), `claimMs` (claim query and materialization), `preClaimMs` (entry through claim), and `queueAgeMs` (message occurrence through claim, including any retry deferral). Existing `ageMs` and `durationMs` semantics are unchanged. These are bounded numeric observations, not additional identifier labels. Do not subtract independent percentiles or treat age as a correlated transport delay.

The provisioned **BrainTab worker latency** dashboard shows p50, p95 and p99 next to traffic and backlog state. Prometheus rules compare command p95 with 500 ms, overdue rounds with 5 seconds and pending Outbox age with 30 seconds. Aggregate identical database snapshots with `max`, not `sum`, when multiple API instances report them.

### Shared game snapshots

Turn on `Observability__GameSnapshotReporter` on one designated process per
database only. The default is off. Polling defaults to 30 seconds. Every poll
reads the latest persisted round in each open room and counts distinct
participants with a live connection lease and current membership. Lobby,
answering, reviewing and results series include explicit zeros. Closed and
finished rooms do not count as active. An unsuccessful poll suppresses samples
until a fresh database read succeeds. Restarting does not increment counters.

During overlap, enabled instances compete for the database-local PostgreSQL
session advisory lock (1112686932, 10). Only its owner reads and emits samples.
The winner holds one dedicated unpooled connection. Standbys retry on the next
interval. Use a direct or session-affine database endpoint for this optional
reporter. Transaction pooling is incompatible with session locks. Budget one
extra connection for the leader and transient connections during election.

For historical samples that overlap during handover, take the maximum per database and phase
within one environment, never the sum of replica snapshots. Use a separate
maximum for the connected-player gauge. Do not attach identifiers to either.

### Committed game outcomes

An explicit host finish from InGame counts one completion. Closing an InGame room when the final member leaves or expires counts one abandonment. A host transfer, an empty lobby and the closure of an already finished game do not count as game outcomes. Finalizing the score for a round counts one scored round, independently of the later game outcome. Emit these counters only after the owning database transaction commits. Replayed receipts, rejected commands and rolled-back writes contribute nothing. These process counters are operational signals and cannot replace a durable ledger.

### Optional PostgreSQL statistics

Leave `Observability__StatisticsConnection` unset to disable the exporter.
Use an existing, separately managed monitoring connection on one reporter.
No role is created or granted. This version checks whether the caller already
has full statistics visibility, because PostgreSQL otherwise hides other
sessions. Do not grant broader access just to enable the exporter. The fixed
query reads only database size, deadlock and rollback totals, active client
sessions and lock waiters for the current database, excluding itself.
The interval defaults to 30 seconds and the per-sample timeout is 5 seconds.

Gate results on `postgres_statistics_available == 1`. An access or collection
failure removes the current sample. Treat a missing, stale or zero availability
indicator as no data. A successful sample with zero lock waiters is a real zero.
Database totals may reset after a statistics reset. Use rates that handle resets.
The separate EF acquisition histogram includes opening overhead as well as pool
waiting. Compare with Npgsql pending requests, timeouts, used and maximum slots.
