# Architecture decision 001 — OpenTelemetry and Grafana

**Status — Proposed.** The game runs as a single ASP.NET Core host with background work and PostgreSQL. We need local diagnostics, a way to follow asynchronous operations and a deployment path that allows changing telemetry providers.

## Decision

Use structured `ILogger` events, `ActivitySource` traces and `System.Diagnostics.Metrics.Meter` instruments. Configure OpenTelemetry once at the composition root. Keep JSON console logs for local diagnosis. Send telemetry over OTLP to a Collector when configured. Avoid shipping the same logs again from container stdout.

```mermaid
flowchart LR
    Web[React] -->|HTTP and SignalR| Host[API and GameHub]
    Web -.->|Approved client events| Host
    Host --> DB[(PostgreSQL)]
    Workers[Hosted workers] --> DB
    Host -->|OTLP| C[OpenTelemetry Collector]
    Workers -->|OTLP| C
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

Keep Domain independent of telemetry libraries. Instrument business outcomes at the application boundary after persistence succeeds. Use the existing logging abstraction and defer an additional logging framework or shared project until a concrete requirement appears.

## Deployment and failure isolation

The existing local workflow remains available.

```powershell
docker compose up --build
```

After the monitoring stack lands, the proposed opt-in workflow is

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

| Proposed route | Healthy response | Failure behavior |
|---|---|---|
| `/health/live` | 200 when the process can serve a probe | No dependency calls |
| `/health/startup` | 200 after host initialization | 503 while initialization is incomplete if reachable |
| `/health/ready` | 200 when the selected mode can serve traffic | 503 on missing required configuration, dependency failure or timeout |
| `/api/health` | Preserve the existing mock contract during migration | Keep legacy consumers separate from deployment probes |

Use bounded PostgreSQL checks in database mode. Explicit mock mode can run without PostgreSQL. A production deployment requiring persistence must fail closed if configuration is missing. Keep the one-shot migration job separate and verify its exit status before starting the API. Add Redis checks only when Redis becomes a required dependency. Monitor worker progress separately.

Return minimal public responses without exceptions, hostnames or credentials. Exclude probes from command metrics and suppress repetitive success logs. Move deployment checks to the new routes before reviewing retirement of the legacy contract.
