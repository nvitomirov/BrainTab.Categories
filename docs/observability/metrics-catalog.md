# Metrics catalog and dashboards

Names below are proposed Prometheus series after export. Verify actual names and units against the scrape output before provisioning dashboards. Use seconds for durations, bytes for memory and Unix seconds for timestamps. Counters increase until process restart. Gauges describe current state. Histograms capture distributions.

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
| `outbox_oldest_message_age_seconds` | Gauge | Time since creation of the oldest unpublished row |
| `outbox_dispatch_duration_seconds` | Histogram | One publication attempt by outcome |
| `outbox_retries_total` | Counter | Persisted retry schedules |
| `worker_last_success_timestamp_seconds` | Gauge | Last successful poll, including empty polls, per enabled worker and instance |
| `worker_enabled` | Gauge | 1 for a started worker, 0 when disabled |
| `worker_poll_status` | Gauge | 0 disabled, 1 starting, 2 idle (empty), 3 active (row found), 4 failed |
| `worker_stalled` | Gauge | 1 when the [poll deadline](service-level-objectives.md#worker-freshness) has passed, otherwise 0 |

The API publishes these four observable gauges in process on the `BrainTab.Categories.Workers` meter. Subscribe to this meter when configuring the OpenTelemetry metrics provider. The only point attribute is `worker`, with values `OutboxWorker`, `RoundExpirationWorker` and `RoomLifecycleWorker`. Supply `service.instance.id` on the resource when exporting. The local Collector maps it to Prometheus `instance`. Keep replicas separate. The local smoke test exercises this mapping with synthetic OTLP data.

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
