# Isolated load and recovery harness

The BE-08 runner is intentionally separate from hosted smoke tests. Never send its traffic to Render or any shared service. The CLI requires an explicit disposable acknowledgement, an exact revision, and an HTTP loopback origin; redirects are rejected for HTTP commands.

## Run

On a Docker-capable isolated machine, from the repository root:

```sh
export DEPLOY_REVISION=$(git rev-parse HEAD)
npm ci --prefix src/BrainTab.Categories.Web
docker build --build-arg "BUILD_REVISION=$DEPLOY_REVISION" -f docker/render/Dockerfile -t categories-load:test .
node --test tests/load-recovery.test.mjs
node scripts/test-load-recovery.mjs
```

The wrapper creates a random private network, temporary PostgreSQL, a loopback-only port and an API with 512 MiB and one CPU. Only its named containers and network are removed. The default is two four-player rooms for at least 30 seconds. The PR workflow runs the modest smoke followed by a bounded 10-room, four-player, two-minute progression with 30-second ramp. It publishes separate JSON reports, never automatically runs the 100-room trial. Explicit manual dispatch of the dedicated Isolated load smoke workflow, once available on the default branch, accepts validated workload inputs and an optional spike; maximum 100 rooms and 30 minutes at steady load. Increase gradually with `LOAD_ROOMS`, `LOAD_DURATION_MS`, and `LOAD_RAMP_MS` if the isolated machine can handle the workload. The proposed baseline is 100 rooms, 4 players, a ten-minute ramp and 30 minutes at steady load:

```sh
LOAD_ROOMS=100 LOAD_DURATION_MS=1800000 LOAD_RAMP_MS=600000 node scripts/test-load-recovery.mjs
```

Start smaller and stop if resources are constrained. Each room completes at most one round per 15 seconds to avoid an accelerated synthetic voting loop consuming participant quotas unrealistically. Rate limits are not raised, and unexpected HTTP status codes are counted with a bounded operation name, never a room or answer ID. The upper bound is 100 rooms. To exercise a returning spike below the cap, e.g. `LOAD_ROOMS=2 LOAD_DURATION_MS=120000 LOAD_SPIKE_ROOMS=4 LOAD_SPIKE_DURATION_MS=30000 node scripts/test-load-recovery.mjs`. Extra rooms begin one third into the steady window and retire after their current round once the spike window ends. Actual concurrent rooms and reconnect cohort are measured; no configured target is evidence of achieved load. A 2–3× spike above 100 requires a reviewed capacity plan; this runner does not silently raise that cap. These trials use synthetic answers and never existing player data.

## Evidence contract

`load-report.json` records schema version 1, exact revision, configuration/limits, scenario counters and raw latency samples, missing sample counts, sanitized errors and integrity failures. Counters represent observed expected-success commands and reconnect attempts: attempted includes timeouts, expected includes missing planned attempts if known. Intentional rejection is separate. An interrupted/incomplete scenario cannot establish the success rate for unattempted traffic. Recovery duration samples are separate from command samples. API restart duration is readiness recovery, separately from reconnect durations. Baseline rooms establish their lobbies and start before the steady-window clock begins; first baseline exit bounds observed steady duration. The runner marks the workload incomplete if it falls short of configured baseline duration or spike peak, if known planned commands/recoveries are missing, or if integrity assertions fail. The sample command and event timestamps are monotonic elapsed times on one client process. Event receipt latency is a command-to-SignalR-receipt approximation, not event-to-browser-render latency. Lobby setup time is reported separately and never counts as a browser display sample. The deadline sample is measured after the review event, not a deliberately early submit. For a small cohort rounding selects at least one actor; report the actual cohort size before generalizing its percentage. Numeric latency summaries use nearest rank and empty sets produce null percentiles.

The harness checks personalized saved answers, idempotent submit/vote replay, round advancement, independent membership, cross-room event leakage and four unique ten-point scores. The Docker wrapper installs a disposable-only disabled trigger/control row before API startup. Activation is a bounded data update rather than DDL while workers run. It verifies exactly one matching unprocessed event, abruptly kills the named API container, disables the gate, releases that event and starts the same container against the same database and fixed loopback endpoint. Failure-stage names and SQLSTATE (when available) are sanitized; raw command strings and stderr are not included. It then checks the row was processed and the submitted answer recovered. Readiness and delivery duration are separate. Only a successful observed run establishes this pending-Outbox crash evidence. The Docker wrapper samples API and database CPU/memory, harness RSS, database connection count and lock waiters asynchronously at approximately five-second intervals. Missing observations stay null and are counted; the sampler is stopped before resource cleanup. Worker queue and production monitoring, a real browser and a full-scale trial are separate outstanding evidence. No pilot SLO pass is established by the smoke alone.
