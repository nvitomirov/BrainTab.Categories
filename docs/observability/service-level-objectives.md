# Pilot objectives and alerting

Evaluate each [load and recovery trial](../01-interesting-geography-quiz/08-plan/26-load-and-recovery.md) separately. Report the revision, environment, duration, sample counts, missed observations and p50/p95/p99 for latency. These pilot targets are proposed release criteria. Production evaluation windows and notification recipients remain open decisions.

| Indicator | Pilot target | Evaluation |
|---|---|---|
| Valid command success | ≥ 99% | Successful expected-valid attempts divided by expected-valid attempts, including timeouts |
| Reconnect success | ≥ 99% | Episodes restoring membership and current state divided by all interrupted episodes eligible for recovery |
| Command latency | p95 < 500 ms | Server command boundary through completion |
| Event propagation | p95 < 2 s | Event creation through receipt by intended connected clients |
| Review transition | Every transition ≤ 5 s late | Compare committed review start to EndsAt and inspect outstanding overdue rounds |
| Lobby display | ≤ 3 s | Invitation navigation to visible lobby on a documented good mobile network |
| Integrity | Zero violations | Duplicate results, cross-room disclosures and permanently stuck rooms |

Use the test harness to classify expected outcomes before sending commands. Verify deliberate late or invalid requests are rejected immediately. Unexpected rejection of a valid command is a failure. Count timed-out reconnects as failures at the trial deadline. Report missing deliveries separately and reconcile expected recipients against acknowledgements. Never declare a pass from a histogram that omits lost events. Verify integrity against synthetic room records and visible state after recovery.

## Initial Grafana alert rules

These thresholds are starting values for staging. Calibrate them with baseline and spike results. For percentages and percentiles, start with at least 100 eligible observations per evaluation window. Keep availability and integrity checks active at low volume.

| Alert | Proposed condition | Severity | Investigation |
|---|---|---|---|
| API unavailable | Independent HTTP probe fails continuously for 1 min | Critical | [Availability](runbooks/README.md#availability) |
| Database unavailable | Database probe fails continuously for 1 min | Critical | [Availability](runbooks/README.md#availability) |
| High error rate | 5xx exceed 2% of non-probe requests over 5 min | High | [API and database](runbooks/README.md#api-and-database) |
| Slow commands | Command p95 exceeds 500 ms over 10 min | Warning | [API and database](runbooks/README.md#api-and-database) |
| Database pool saturation | In-use connections exceed 85% of configured capacity for 5 min | Warning | [API and database](runbooks/README.md#api-and-database) |
| Round expiration delayed | Oldest overdue round exceeds 5 s on two consecutive checks | High | [Workers](runbooks/README.md#workers) |
| Outbox backlog | Oldest pending event exceeds 30 s with dispatch enabled | High | [Workers](runbooks/README.md#workers) |
| Worker stopped | Expected, awake instance reports [a stalled worker](#worker-freshness) | Critical | [Workers](runbooks/README.md#workers) |
| Reconnect failures | Over 1% of completed episodes fail in 10 min | Warning | [Live updates](runbooks/README.md#live-updates) |
| Telemetry missing | Expected target or heartbeat absent for 2 min | High | [Telemetry](runbooks/README.md#telemetry) |

An outbox retry can legitimately wait up to 60 seconds. Show the next eligible retry time and sustained backlog growth when evaluating a 30-second breach. Revisit the threshold if expected retries repeatedly trigger it.

Group notifications by environment, service and incident. Suppress dependent symptoms during a confirmed database outage. Route critical incidents to the designated responder, high severity to the service owner and warnings to a review queue. Include time range, dashboard link, current value and runbook. Test firing and recovery with a local receiver before enabling external delivery. Use independent monitoring for complete monitoring-stack outages.

### Worker freshness

Evaluate `worker_stalled == 1` separately for each enabled worker on each expected, awake instance. The gauge already includes the timeout. A second one-minute hold would delay detection. Use fresh samples and exclude [scheduled sleep](../deployment/render-supabase.md#sleep-restart-and-operating-limits) and retired instances. Route unexpected loss of the entire stream to the telemetry rule.

The first 30 seconds after worker start are a grace period. Without any successful poll, a stall begins strictly after 90 seconds from start. Once a poll succeeds, the deadline is 60 seconds from that success, including successes during startup. Exactly 60 seconds is still healthy. The next successful check clears the stall immediately, even with an empty queue. Elapsed time uses the monotonic clock. Collection and export intervals determine when a change becomes visible. Keep normal polling intervals below the timeout.

## Controlled alert verification

Use synthetic data in the isolated local monitoring stack. Do not pause or corrupt a shared worker.

1. Send at least 100 synthetic command observations in ten minutes, then hold p95 above 500 ms for the full rule window. Confirm `BrainTabSlowCommands` fires. Return p95 below 500 ms and confirm recovery.
2. Pause only the synthetic round worker after creating a round due within the trial. Confirm `round_expiration_oldest_age_seconds` crosses 5 seconds on two scrapes and `BrainTabRoundExpirationDelayed` fires. Resume the worker, verify the transition commits, the gauge returns to zero and the alert resolves.
3. Pause only synthetic Outbox dispatch after committing a safe event. Confirm the pending count grows and oldest age crosses 30 seconds. Resume dispatch, verify publication, then confirm `BrainTabOutboxBacklog` resolves.
4. Record the revision, rule state timestamps, query screenshots, sample counts and recovery duration. If a database query fails, treat the snapshot as unavailable; never turn a missing observation into zero.

The worker-freshness alarm from OBS-06 is separate. These checks exercise work latency and backlog state, not the last-success heartbeat.
