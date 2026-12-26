# Isolated pilot alert routing

The optional alerting overlay adds Alertmanager and a bounded, in-memory local
capture service to the existing monitoring stack. It preserves the worker rule
file once and adds pilot incident rules. Configuration is not enabled by the
Render deployment and does not send email, chat, or any other external
notification. In a disposable project, combine `compose.observability.yaml`
and `compose.alerting.yaml`. The capture receiver has no published port and
must not be used with private production data.

The thresholds follow [pilot objectives](service-level-objectives.md). API and
database probes must fail continuously for a minute. High server error rate
requires non-probe request totals, at least 100 observations and a 5-minute
5xx fraction above 2%. Pool use requires positive configured capacity and
sustained utilization above 85% for five minutes. Reconnect errors use at
least 100 completed successful/failed terminal outcomes over ten minutes;
replaced or cancelled attempts are not completed episodes, and missing
observations cannot establish success. Worker stall requires a fresh (<15s,
three scrape intervals in the local fixture) enabled-worker snapshot. The
telemetry missing alert permits a 15-second sample-arrival window before the
two-minute absent period. These timing allowances are provisional local
fixture settings, not production notification decisions.

## Input contract and planned sleep

The rules require bounded `environment` and `service` dimensions and an
independent expected-awake series `braintab_expected_awake` (1 awake,
0 planned idle), supplied externally to the game process. The normalized probe and expected-awake samples must be fresh (<15s, three
local scrape intervals); an old failed probe or stale expected-target inventory
cannot create a critical alert. Prometheus's sample timestamp gate is only a
local fixture defense: a Collector that re-exposes old points with new scrape
timestamps requires an independently validated source timestamp/freshness
contract before live integration. Both worker-enabled and worker-stalled flags
must be fresh. The missing-heartbeat
rule cannot work if the expected-target inventory disappears with telemetry.
Never synthesize presence or absence from a blank dashboard. A positive
`braintab_probe_success{dependency="api|database"}` confirms a probe, and
0 is an observed failure. The independent probe and expected-target inventory
are not implemented by this overlay. The integration will require a separately
reviewed source and schedule. No probing of Render or keepalive requests occurs.

`braintab_http_requests_total{probe="false",status_class="2xx|3xx|4xx|5xx"}`
is a proposed bounded normalization contract, not an existing exported counter.
Existing pool, client-event and worker series must have environment and service
labels before these rules can evaluate. The current synthetic Collector
intentionally strips application labels and no central exporter is enabled;
this PR does not change the export/privacy contract. Unknown data must remain
unknown, and no green synthetic rule test constitutes a production alert.
Previously implemented worker latency rules are retained unchanged; they are
not sleep-gated and do not establish an expected-awake inventory. No blanket
claim of sleep suppression is made. Keep the overlay local until a hosted
routing/sleep strategy has been approved.

## Grouping and inhibition

The local receiver groups by environment, service and incident. Critical maps
to the designated responder **role**, high to the service owner role, and
warning to a review queue role. These labels establish responsibility without
naming anyone or activating external delivery. Existing worker alerts obtain
routing labels in the optional Prometheus alert relabel step. A database
outage suppresses only the related error-rate, pool-saturation and reconnect
symptoms for the same environment, service and incident. It does not suppress
a different environment or independent API availability failure. Notifications
include the existing incident runbook annotation. Two-second grouping and
five-minute repeat are test-only local settings.

The dedicated CI evaluates the new and existing Prometheus rule fixtures with
promtool, checks Alertmanager configuration with amtool, and starts only
the Alertmanager and capture containers on its own Compose project network.
Two independently scoped incidents are submitted to Alertmanager's API
to exercise the real routing and inhibition engine; then both are resolved.
Expected: two firing notifications, two resolved notifications, zero firing
notifications for the inhibited symptom, and one independent symptom delivered.
Report actual counts from the CI log, not this expectation. This separates
rule evaluation from local notification delivery and does not claim live
Prometheus-to-Alertmanager traffic from a deployed game. The test always
removes only its disposable project and volumes.
