# Incident runbooks

Record the affected environment, UTC interval, release revision, affected operations and first failing signal. Compare against the last healthy deployment. Keep evidence free of player data. Follow the [release and rollback procedure](../../01-interesting-geography-quiz/08-plan/27-release-and-rollback.md) for release-related failures.

## Availability

1. Check `/api/health` for a responding process and `/api/health/startup` for a fully initialized host. If startup returns 503 or the connection fails, inspect host logs, container state and the migration exit code. Confirm that `/api/health/ready` returns HTTP 200 with JSON containing `status: "ready"` and the expected revision. Reject HTML loading pages.
2. If liveness works and readiness fails, check PostgreSQL connectivity from the API network, connection limits and migration compatibility. Restore the failed dependency before restarting healthy processes.
3. Verify consecutive healthy probes and a database-backed synthetic operation. Confirm the alert resolves.

## API and database

1. Break down latency and failures by route, command, instance and revision. Separate invalid requests from internal errors. Follow a slow trace to identify time in application code, database access or external calls.
2. Compare CPU, garbage collection, thread queues, active connections, pool limits, transaction duration and lock waits. Identify long transactions without copying raw SQL or parameters.
3. Reduce synthetic load or revert the offending release through the release procedure. Confirm p95, error rate and pool utilization recover under comparable traffic.

## Workers

1. Confirm the instance should be awake and is still exporting. Check [worker gauges](../metrics-catalog.md) by instance and worker. A database-free host reports disabled workers. Check the startup window before investigating a missing first timestamp. If the entire stream is missing, follow [Telemetry](#telemetry).
2. For overdue rounds, compare deadlines with committed review starts. Check database locks and capacity before scaling. For Outbox lag, compare retry schedules, publication errors and event IDs across attempts. Check `outbox_backlog_sample_available` before interpreting a last-known backlog snapshot; zero availability means stale, not an empty queue. Inspect bounded `OutboxBacklogSampleFailed` events separately from dispatch health.
3. Restore the dependency or failed worker. Preserve pending records and use the existing retry path. Avoid manual publication and edits to finalized results.
4. Verify that the last success advances and `worker_stalled` returns to 0, including on empty polls. Check that the queue drains, each round enters review once, late answers stay rejected and repeated deliveries cause no duplicate effects.

## Live updates

1. Compare connection churn, subscription failures, resync traffic and reconnect outcomes by revision. Follow one synthetic event through commit, dispatch, broadcast, receipt and applied version.
2. Check proxy forwarding, transport negotiation, room subscription restoration and instance routing. Check the backplane only if deployed.
3. Exercise reconnect during saving and voting. Confirm membership, private snapshot contents and latest state version. Stop promotion immediately on cross-room exposure or duplicated results.

## Telemetry

For an HTTP 500, use the public request ID to find `RequestFailed` and, when enabled, `HttpRequestCompleted`. Inspect the diagnostic error code and correlate the trace, command and worker IDs. A failure on a started response may retain its original 2xx status. Check the outcome before treating it as a successful response.

1. Compare independent availability checks with scrape targets, Collector health, dropped batches, queue depth and backend storage. A blank panel cannot establish that the game is idle.
2. Verify exporter configuration, network access, credentials without printing them, retention and disk capacity. Restore the failing component and check for gaps.
3. Generate a synthetic request and confirm its counter, sanitized log and sampled trace are queryable. Confirm gameplay continued during the outage and record any unrecoverable observation window.
