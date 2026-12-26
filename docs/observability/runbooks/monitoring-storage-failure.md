# Monitoring storage failure rehearsal (OBS-16)

[Incident runbooks](README.md) · [Monitoring architecture](../architecture.md) · [Metrics](../metrics-catalog.md)

A successful collector HTTP response is an intake result, not a persistence or delivery
acknowledgment. A query failure can mean an unavailable data source, not permanently lost
telemetry. An empty queue or healthy application also does not prove that a signal was
stored. Diagnose the receiver, storage and query paths independently.

## Dedicated disposable verification

The PR workflow **Monitoring failure rehearsal** uses the current candidate image and
the existing observability Compose configuration in a uniquely named project with random
loopback ports. It replaces only that project's Tempo volume using a 16 MiB hard-limited
tmpfs. A separate, network-disabled helper writes at most 17 MiB to that bounded filesystem,
and the test requires an actual ENOSPC error and an independent zero-free-space measurement.
It does not consume host disk space to simulate a production incident.

The rehearsal verifies:

1. Fresh synthetic traces, metrics and logs are queryable through Grafana and the application
   is ready on its own isolated PostgreSQL stack.
2. The bounded Tempo filesystem is full. Record whether a new collector-accepted trace is
   queryable while full; a retrieved trace may be served from memory rather than durable
   storage. Do not assume that every accepted trace is lost.
3. Stop Tempo and Prometheus; this removes the trace store/query path and metric scrape.
   Independently verify each query is unavailable while the collector accepts a fresh
   synthetic trace and metric. No actual hosted telemetry is generated.
4. During the outages, execute the existing real two-player HTTP/SignalR smoke. It covers
   private draft visibility, idempotent submission, votes, recovery and exactly one next
   round. Verify two persisted result rows and two answer result rows in round one, nonzero
   scores, processed outbox messages and no remaining pending outbox. Restart the API and
   verify readiness and both personalized sessions. The production application exporter
   is not enabled by this exercise; artificial collector signals and actual game behavior
   are deliberately separate. This is not evidence of app-exporter failure isolation.
5. Release the fill file and restart the stopped services. Verify queryable fresh telemetry,
   then query the two synthetic outage traces and count how many are still absent at the
   recovery read. Absence is a bounded observation, not a permanent data-loss assertion;
   retried batches may arrive later. A distinct recovery metric value is required, independently of
   the earlier sample received while scraping was off; the regression test rejects
   the retained outage value.
6. Record durations for baseline, resource exhaustion, service outage/game/restart and
   recovery, accepted and retrievable test signals, test revision and cleanup. Do not infer
   production loss rates, storage budgets, or RTO from CI. All fixtures, names, accounts
   and answers are synthetic; no raw session cookies or answers appear in the report.

To run on a disposable Linux Docker host from a repository checkout, with Node 24:

```sh
npm ci --prefix src/BrainTab.Categories.Web
export DEPLOY_REVISION="$(git rev-parse HEAD)"
docker build --build-arg "BUILD_REVISION=$DEPLOY_REVISION" \
  -f docker/render/Dockerfile -t categories-observability-failure:test .
BRAINTAB_TEST_IMAGE=categories-observability-failure:test node scripts/test-monitoring-failures.mjs
```

Never fill storage on an existing database, monitoring server, host disk, or named shared
Compose project. Do not stop hosted services. The script cleans up the isolated project,
its private containers, temporary volume/network and override; remove the locally built
candidate image separately if no longer needed.

## Operational response

First establish whether game commands and workers progress independently of missing
monitoring. Use the API readiness contract and bounded synthetic gameplay, not real player
data. Preserve existing game state and do not restart a healthy API merely because a
dashboard is blank. Check storage capacity and health, collector retry/rejection evidence,
scrape target availability and query-path health. Record the time range with insufficient
evidence. Restore the failed backend or approved storage capacity and verify new signals
end to end. If game integrity, authorization or availability is impaired, follow the
relevant service incident procedure and stop unsafe changes rather than hiding the problem
with monitoring retries.
