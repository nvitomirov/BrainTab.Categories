# Pilot dashboards

The optional local Grafana stack provisions six overview dashboards from the
read-only mounted dashboard directory: System, Game, API, Real-time, PostgreSQL
and Background Processing. The earlier worker latency, PostgreSQL pool and
client pilot dashboards remain unchanged for their existing probes.

Each overview uses the existing `prometheus` datasource UID. Choose an
environment, build revision, and a single bounded workload (`live`,
`synthetic` or `mock`); the time picker controls the windows. The environment
and revision filters join against the Prometheus exporter’s `target_info`
resource labels on `job,instance`. The workload filter is a point-label filter.
Metrics without that dimension are intentionally absent instead of silently
being classified as live. The Collector scrape panel is an explicitly
unscoped infrastructure indicator, not a test of API readiness.

The dashboard title and runbook link identify the area under investigation.
The Explore link opens Grafana for choosing Loki or Tempo, retaining the
time range; the provisioned Loki datasource links existing trace IDs to Tempo.
Never paste player data, raw SQL or private identifiers into diagnostics.

Quantiles aggregate histogram buckets before computing p50/p95/p99. A sample
count over the selected time range has a separate axis; interpret it as
coverage, not a latency measurement. Rate panels use the Grafana rate interval.
The database-backed room, player and pending gauges use max instead of adding
identical replicas. Unavailable PostgreSQL statistics are gated by the
availability gauge; a successful zero stays zero. Empty results show No data
and gaps are not connected to zero. Do not infer health from missing metrics.

The Collector remains synthetic-only by default and app export is not enabled
by this change. Some instrument names are normalized by exporters; do not
interpret a blank panel as zero traffic or claim production coverage until the
actual environment confirms its series and dimensions. In particular, the
local Collector does not yet preserve phase, method, route, outcome or command
attributes and the client pilot exporter has a different limited label set.
This change deliberately does not widen the allowed attributes or turn
network export on. The overview uses aggregate measurements where the bounded
breakdown is unavailable.

The dedicated CI checks all six provisioned dashboards in a disposable
Compose stack. It sends known synthetic and live-labelled **fixture** samples
with two distinct revisions, verifies selected scope, real zero and absent
samples through Grafana’s Prometheus proxy, and removes its own project and
volumes. No hosted traffic is involved. This is a dashboard delivery check,
not a full measurement of application traffic or a pilot acceptance result.
