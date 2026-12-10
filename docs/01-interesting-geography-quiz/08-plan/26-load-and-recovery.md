# 26. Load, stress, soak, and recovery

The purpose is to measure a complete game under load. HTTP requests exercise commands, while simulated players using a SignalR client maintain connections, join groups, and acknowledge received versions. A few Playwright sessions measure the experience of real users.

| Trial | Load | What to check |
|---|---|---|
| Baseline load | Ramp up over 10 minutes to 100 rooms with 4 players each, then sustain for 30 minutes | Commands, deadlines, voting, points, and readiness by room |
| Short spike | Jump to 2–3 times baseline load and return | Latency, errors, worker backlog, and recovery |
| Stress | Gradually increase within staging's allowed capacity | First bottleneck and load at which targets cease to hold |
| Soak | Extended session with successive rounds; also measure browser behavior for at least 20 rounds | Memory growth, connection count, TTL expiration, and locked resources |
| Reconnect | Temporarily disconnect 5–10% of simulated players during saving and voting | Duplicate retries, membership recovery, and version synchronization |

Proposed tools are k6 for HTTP traffic and a player simulator for SignalR. Use isolated staging and synthetic rooms. Record instance specifications, active player count, and actual commands per second so two measurements can be compared.

## Proposed pilot targets

- At least 99% of commands expected to succeed do succeed, and 99% of reconnections succeed. Deliberately late or invalid requests are measured against their expected rejection.
- Command p95 below 500 ms and browser event propagation p95 below 2 s. Record p50 and p99 too.
- Transition no later than 5 s after the deadline, while rejecting late entry immediately. As an initial target, display the lobby within 3 s on a documented good mobile network.
- Zero duplicate results, cross-room data leaks, or permanently stuck rooms.

The report includes command errors, worker lag, PostgreSQL CPU and connections, lock waits, Redis latency, SignalR reconnections, and process memory. After interruptions, inspect actual test room records and compare results with expectations.

## Round expiration backlog

Measure how many overdue rounds are waiting for review, how long the oldest has been waiting, and the time from `EndsAt` to the start of review. After a load spike, check whether these values return to baseline. A backlog delays review while answer submission still closes at `EndsAt`.

Each PostgreSQL-backed API replica runs one expiration worker. A worker processes one round per transaction and immediately looks for another due round. PostgreSQL's `FOR UPDATE SKIP LOCKED` lets replicas process different rounds concurrently.

If the backlog keeps growing or transitions repeatedly miss the 5-second pilot target, compare the rate at which rounds expire with the rate at which they enter review. Check PostgreSQL CPU, connection usage, and lock waits before adding replicas. If PostgreSQL has capacity and the API needs more replicas, scale the API and workers together. If the API has enough capacity and round expiration remains the bottleneck, consider a separate worker deployment so it can scale independently. Repeat the load trial to verify that the backlog drains and each round produces exactly one review-start event.

[← Documentation index](../00-index.md)
