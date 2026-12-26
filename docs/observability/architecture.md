# Architecture decision 001 — Serilog, OpenTelemetry and Grafana

**Status — Proposed.** The game runs as a single ASP.NET Core host with background work and PostgreSQL. We need local diagnostics, a way to follow asynchronous operations and a deployment path that allows changing telemetry providers.

## Decision

Use `ILogger<T>` throughout application and infrastructure code. Configure Serilog in the API host as the single logging provider for structured console output, startup diagnostics, request completion events and optional sinks. This gives the host one place to enforce the [logging policy](logging-guidelines.md). The cost is maintaining sink dependencies and testing each output for privacy and delivery failures.

Use OpenTelemetry with `ActivitySource` and `System.Diagnostics.Metrics.Meter` for traces and metrics. When central logging is enabled, the Serilog OTLP sink owns log export. Disable duplicate OpenTelemetry log providers and stdout forwarding to the same backend. Seq is a local development option. See the [eight-step rollout](serilog-implementation-plan.md).

```mermaid
flowchart LR
    Web[React] -->|HTTP and SignalR| Host[API and GameHub]
    Web -.->|Approved client events| Host
    Host --> DB[(PostgreSQL)]
    Workers[Hosted workers] --> DB
    Host -->|ILogger| S[Serilog]
    Workers -->|ILogger| S
    S --> J[JSON stdout]
    S -.->|Local development| Q[Seq]
    S -->|OTLP logs| C[OpenTelemetry Collector]
    Host -->|Traces and metrics| C
    Workers -->|Traces and metrics| C
    C -->|Logs| L[Loki]
    C -->|Traces| T[Tempo]
    P[Prometheus] -->|Scrape metrics| C
    P -->|Scrape| E[PostgreSQL exporter]
    E --> DB
    G[Grafana and alerting] --> P
    G --> L
    G --> T
```

Grafana queries each backend. Provision data sources with stable identifiers, dashboard links from metrics to traces via exemplars where available, and log links by trace ID. Keep trace IDs as structured log fields outside the Loki stream labels.

## Responsibilities

| Proposed location | Responsibility |
|---|---|
| `src/BrainTab.Categories.Api/Observability/` | Registration, resource identity, request logging, exception handling, filters and export |
| `src/BrainTab.Categories.Api/HealthChecks/` | Probe contracts and dependency checks |
| `src/BrainTab.Categories.Application/Diagnostics/` | Command timings, outcomes and activities using runtime abstractions |
| `src/BrainTab.Categories.Infrastructure/Diagnostics/` | Database, expiration and outbox measurements |
| `src/BrainTab.Categories.Web/src/observability/` | Error boundary, request failures, reconnects and delivery timing |
| `observability/` | Collector, Prometheus, Loki, Tempo, PostgreSQL exporter and Grafana configuration |

Keep Domain independent of telemetry libraries. Emit business outcomes only after persistence succeeds. Keep Serilog packages in the API project and defer a shared telemetry project until multiple hosts need the same setup.

## Deployment and failure isolation

Run the local stack from the [Docker directory](../../docker/README.md).

```powershell
docker compose up --build
```

For the [optional local monitoring stack](../../docker/README.md#optional-local-monitoring), set the Grafana password in `docker/.env` and run the following from the same directory. The [Collector](../../observability/collector/config.yaml) accepts synthetic OTLP signals. Application export and the PostgreSQL exporter remain separate work.

```powershell
docker compose -f compose.yaml -f compose.observability.yaml up --build
```

- Use `service.name`, `service.version` (build revision), `deployment.environment.name` and instance identity consistently. Distinguish mock, synthetic and real workloads. Use the same revision across API, migration job and web artifacts.
- With no OTLP endpoint configured, disable network export. Configure bounded queues, batch sizes, timeouts and retries. Count dropped signals. A failed export must never block a game commit, readiness or worker progress.
- Validate and redact fields before emission. Apply a second allowlist in the Collector. Keep telemetry backends private, bind local dashboards to loopback and use authenticated encrypted transport outside the local network. Give the database exporter only the access needed for approved statistics.
- Provision Grafana data sources, dashboards and alerts from versioned files. Keep credentials and notification destinations outside source control. Before staging, assign owners and set retention, storage limits, sampling and access permissions for each signal.
- Full tracing is useful for isolated synthetic trials. Size production sampling against measured load. Keep aggregate metrics independent of trace sampling. Test loss of the collector and storage exhaustion.
- Running multiple stores consumes memory and disk. The optional Compose file limits local overhead. A managed OTLP destination can replace local storage without changing game logic.

## Health contract

All three probes allow anonymous requests, skip session lookup and return JSON with a validated revision or `unknown`. Responses disable caching.

| Current route | Healthy response | Failure behavior |
|---|---|---|
| `/api/health` | 200 with `status: "ok"` and `mock: false` | A database outage does not affect process liveness. |
| `/api/health/startup` | 200 with `status: "started"` after `ApplicationStarted` | 503 with `status: "starting"` if reachable during initialization. This probe never queries PostgreSQL. |
| `/api/health/ready` | 200 with `status: "ready"` | 503 with `status: "unavailable"` during initialization or if PostgreSQL is missing, unreachable, times out or has pending migrations. |

Render and Compose check `/api/health/ready`. Compose runs `dotnet BrainTab.Categories.Api.dll healthcheck` inside the API container against port 8080 on loopback. It requires HTTP 200, `application/json`, `status: "ready"` and a revision of either `unknown` or a 40-character hexadecimal Git SHA. Redirects, HTML and malformed JSON fail the check. Web waits for `service_healthy` on initial startup.

Each readiness request checks the database again after host initialization. A later outage can mark the API container unhealthy while Web keeps running. Readiness recovers when PostgreSQL accepts connections and the expected migrations are present, without an API restart.

A production deployment requiring persistence must fail closed if configuration is missing. Keep the one-shot migration job separate and verify its exit status before starting the API. Add Redis checks only when Redis becomes a required dependency. Monitor worker progress separately.

Return minimal public responses without exceptions, hostnames or credentials. Exclude probes from command metrics and suppress repetitive success logs.

## Synthetic storage and signal limits

The [optional Compose overlay](../../docker/compose.observability.yaml) is for isolated development and disposable CI runs. Restrict access to the local operator or the running CI job. Each CI run must remove only its own volumes after the probe. Keep the stores private on the monitoring network. The loopback receivers accept only trusted synthetic traffic.

| Signal | Local age limit | Additional local control |
| --- | --- | --- |
| Metrics | 24 h | Prometheus block retention target of 512 MB. Reserve separate space for head data and the write-ahead log. |
| Logs | 24 h | Loki compaction and retention. No hard volume quota is asserted. |
| Traces | 24 h | Tempo block retention. Sample all synthetic traces for reproducible smoke tests. |

The [Collector](../../observability/collector/config.yaml) samples only the trace pipeline. Leave the deterministic 100% setting in the smoke environment. To measure a lower trace percentage, replay the same synthetic workload in a separate, disposable stack and compare metric totals before and after changing the trace percentage. Record the received trace count separately. The worker dimension has three permitted values (OutboxWorker, RoundExpirationWorker and RoomLifecycleWorker). Workload has three (mock, synthetic and live). Unknown values lose the attribute. Never place room, connection or player identifiers into those dimensions.

Record volume usage before and after a fixed interval. Report elapsed seconds and byte deltas per store, extrapolating daily growth as delta bytes × 86400 / elapsed seconds only before compaction. Measure again after compaction. Check both sides of the age boundary with synthetic timestamps. Retention is asynchronous. A retention target does not guarantee available disk space.

Staging and production have no approved quotas, access assignments or trace percentage in this overlay. Keep hosted export disabled until the operator has sized each signal, assigned access and validated the loss and recovery probes. These telemetry controls never determine business record or Outbox retention.

The local synthetic log probe emits two lines sharing a trace ID. Only the fixed synthetic request template with a 32-character lowercase hexadecimal trace ID is retained verbatim. Other bodies become `[redacted]`. The Loki query must retrieve both the expected template and the redacted companion. A missing record is a failed check. The policy belongs to this disposable probe and must not be used as a production log schema.

The local metric pipeline retains the event dimension only on `client_events_total`.
Allowed values are `round.answer_save_failed`, `signalr.resync_failed`,
`signalr.reconnected`, `signalr.resync_completed`, `signalr.recovery_succeeded`,
`signalr.recovery_failed`, `signalr.recovery_replaced`, `signalr.recovery_cancelled`,
`signalr.delivery_received`, `signalr.delivery_displayed`, `performance.lcp`,
`performance.inp` and `performance.cls`. Unknown names contribute to the
unlabelled total. The isolated probe queries Prometheus through Grafana and
expects three known events and two unlabelled events. It checks dimension
filtering, not end-to-end browser ingestion or a production capacity limit.

The isolated Collector accepts only the probe's fixed identity values
(`obs-smoke`, `smoke-instance`, `local`). The metric pipeline also permits
`smoke-unavailable` for the isolated PostgreSQL availability probe and keeps
only `used` and `idle` on the connection count. Unexpected values are removed
from all three signals. The trace probe deliberately uses forbidden
resource values and an arbitrary operation name. The Tempo response must
contain the same trace ID with the operation replaced by `redacted` and
no marker anywhere in the response. This restricted synthetic profile does
not define the identities or permissions of a hosted application.

The historical block test starts the pinned Prometheus image without networking
and imports three synthetic samples. A separate 8 MiB tmpfs must report an
allocation failure. The same import must work on a fresh 1 GiB tmpfs. It checks the
actual block metadata before and after a restart with the local 24-hour
policy. The 48-hour-old block must disappear and the 12-hour-old and recent
blocks must remain. A second restart uses a test-only one-byte retention
target to check removal under size pressure. This does not simulate a full
host disk, measure daily production growth or change the Compose limits.

### Sampling and metadata checks

The isolated profile drops span events, including attributes, and clears free
text from log severity labels and metric descriptions. Numeric severity and
the metric value remain available. The Docker test sends the same eight
synthetic spans, one log and a counter of eight to fresh Collectors at 100%
and 0% sampling. It retains the configured processors in their original order
and replaces the network exporters with three separate temporary files.
Check for eight and zero exported spans respectively, a counter of eight in
both runs and no synthetic private text in any file. The regular smoke also
checks the original exporters against Grafana and the three stores.

The daily growth test creates two consecutive UTC days of synthetic samples,
one gauge value per minute. It measures allocated block bytes after each
import on a new tmpfs before compaction or retention. Report both increments
with the sample count. They exclude the WAL, replicas and later compaction.
Do not size a hosted deployment from this small single-series fixture.
