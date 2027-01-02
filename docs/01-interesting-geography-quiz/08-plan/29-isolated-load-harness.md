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

The wrapper creates a random private network, temporary PostgreSQL, a loopback-only port and an API with 512 MiB and one CPU by default. Only its named containers and network are removed. The default is two four-player rooms for at least 30 seconds. The PR workflow runs the modest smoke followed by a bounded 10-room, four-player, two-minute progression with 30-second ramp. It publishes separate JSON reports, never automatically runs the 100-room trial on ordinary open/reopen/synchronize events. Explicit manual dispatch of the dedicated Isolated load smoke workflow accepts validated workload inputs and an optional spike; maximum 100 rooms and 30 minutes at steady load. Increase gradually with `LOAD_ROOMS`, `LOAD_DURATION_MS`, and `LOAD_RAMP_MS` if the isolated machine can handle the workload. The proposed baseline is 100 rooms, 4 players, a ten-minute ramp and 30 minutes at steady load:

```sh
LOAD_ROOMS=100 LOAD_DURATION_MS=1800000 LOAD_RAMP_MS=600000 node scripts/test-load-recovery.mjs
```

Start smaller and stop if resources are constrained. Each room completes at most one round per 15 seconds to avoid an accelerated synthetic voting loop consuming participant quotas unrealistically. Rate limits are not raised, and unexpected HTTP status codes are counted with a bounded operation name, never a room or answer ID. The upper bound is 100 rooms. To exercise a returning spike below the cap, e.g. `LOAD_ROOMS=2 LOAD_DURATION_MS=120000 LOAD_SPIKE_ROOMS=4 LOAD_SPIKE_DURATION_MS=30000 node scripts/test-load-recovery.mjs`. Extra rooms begin one third into the steady window and retire after their current round once the spike window ends. Actual concurrent rooms and reconnect cohort are measured; no configured target is evidence of achieved load. A 2–3× spike above 100 requires a reviewed capacity plan; this runner does not silently raise that cap. These trials use synthetic answers and never existing player data.

## Manual two-CPU runs

Select `api_cpus=2` in **Isolated load smoke** with one of these exact input sets. The default of one CPU still supports all validated manual workloads.

| Trial | rooms | ramp_ms | duration_ms | spike_rooms | spike_duration_ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Endurance | 100 | 600000 | 1800000 | 0 | 30000 |
| Spike | 50 | 50000 | 120000 | 100 | 30000 |

The wrapper verifies Docker limits and the cgroup v2 CPU quota before creating players. Check `comparison.initialCgroup` and `comparison.cleanup.verified` in the final JSON artifact. Both runs keep the 512 MiB memory limit, 30-connection pool and manual workload error handling. Compare the measured latency percentiles with the [pilot targets](26-load-and-recovery.md#proposed-pilot-targets) separately from workflow completion.

## Evidence contract

`load-report.json` records schema version 1, exact revision, configuration/limits, scenario counters and raw latency samples, missing sample counts, sanitized errors and integrity failures. Counters represent observed expected-success commands and reconnect attempts: attempted includes timeouts, expected includes missing planned attempts if known. Intentional rejection is separate. An interrupted/incomplete scenario cannot establish the success rate for unattempted traffic. Recovery duration samples are separate from command samples. API restart duration is readiness recovery, separately from reconnect durations. Baseline rooms establish their lobbies and start before the steady-window clock begins; first baseline exit bounds observed steady duration. The runner marks the workload incomplete if it falls short of configured baseline duration or spike peak, if known planned commands/recoveries are missing, or if integrity assertions fail. The sample command and event timestamps are monotonic elapsed times on one client process. Event receipt latency is a command-to-SignalR-receipt approximation, not event-to-browser-render latency. Lobby setup time is reported separately and never counts as a browser display sample. The deadline sample is measured after the review event, not a deliberately early submit. For a small cohort rounding selects at least one actor; report the actual cohort size before generalizing its percentage. Numeric latency summaries use nearest rank and empty sets produce null percentiles.

The harness checks personalized saved answers, idempotent submit/vote replay, round advancement, independent membership, cross-room event leakage and four unique ten-point scores. The Docker wrapper installs a disposable-only disabled trigger/control row before API startup. Activation is a bounded data update rather than DDL while workers run. It verifies exactly one matching unprocessed event, abruptly kills the named API container, disables the gate, releases that event and starts the same container against the same database and fixed loopback endpoint. Failure-stage names and SQLSTATE (when available) are sanitized; raw command strings and stderr are not included. It then checks the row was processed and the submitted answer recovered. Readiness and delivery duration are separate. Only a successful observed run establishes this pending-Outbox crash evidence. The Docker wrapper samples API and database CPU/memory, harness RSS, database connection count and lock waiters asynchronously at approximately five-second intervals. Missing observations stay null and are counted; the sampler is stopped before resource cleanup. Worker queue and production monitoring, a real browser and a full-scale trial are separate outstanding evidence. No pilot SLO pass is established by the smoke alone.

## One-off guarded PR trial

The approved isolated trial is a separate opt-in job, not a larger default smoke. It accepts only a body edit on same-repository PR #118 on `chore/isolated-load-recovery` that adds exactly the current head-specific marker `<!-- isolated-load-staged:<40-character PR head SHA> -->` when that marker was absent in the preceding body. A source commit, unchanged marker or edit to another PR cannot start it. Remove the marker after GitHub creates the job, without editing code. The standard workload is unchanged and does not run on metadata edits.

The job has a hard 60-minute timeout on a standard GitHub-hosted runner. Its runner measures separate progressively larger isolated workloads: 20, 40 and 60 rooms for two steady minutes each, then up to 100 rooms with 30 steady minutes and a five-minute ramp. These are separate disposable containers, not a claim that all configured players were concurrently active. Each stage must demonstrate the observed simultaneous room count and full steady duration before the next starts. Preserve one CPU and 512 MiB for the API, and the same PostgreSQL pool cap. No larger paid runner or hosted environment is needed. The orchestrator reserves five minutes for teardown before the job deadline and will not start a stage unless its target, ramp and setup/recovery allowance fit. A killed process leaves a previously checkpointed incomplete trial rather than a passing result.

Three consecutive observations at or above 95% API CPU, at or above 90% API memory, with database lock waiters, or with unavailable resource telemetry abort a guarded run; one CPU peak or the mere number of idle pool connections is not saturation. Errors, failed attempts and integrity violations halt progression. A stage requires actual attempt/latency/resource evidence, including command p95 no greater than 500 ms, SignalR receipt p95 no greater than 2 seconds and deadline lag no greater than five seconds; a missing report or observation cannot count as passing. The consolidated JSON checkpoints and bounded per-stage observations are written to the job log, without additional artifact storage; detailed stage JSON remains in the isolated runner while the job executes. The actual test-merge revision and PR source SHA are distinct and recorded. Successful endurance does not establish a browser presentation SLO or a separate 2–3× spike: the 100-room cap remains in force.

## One-CPU diagnostic profiling trial

The separate PR-body opt-in `<!-- isolated-load-profile:<40-character PR head SHA> -->` is restricted to the exact same-repository #118 branch and head, and starts only when newly added by a body edit. Remove it after the job appears. It does not change ordinary smoke or the staged acceptance trial. It runs only the 20- and 40-room workloads (80 and 160 players), in that order, at the same one CPU and 512 MiB API cap. The 160-player diagnostic starts only after a successful 80-player load and usable profile. There is no 2-CPU or hosted capacity comparison in this lane.

A separate temporary SDK image installs the pinned .NET counters and trace tools (10.0.745401), not the deployable API image. The API's default local Unix diagnostics socket is accessible through a dedicated volume only to its own UID and a same-UID sidecar with no network or added capabilities. The sidecar has bounded temporary output storage. A counter preflight must establish actual attach and numeric CPU, GC heap and thread-pool queue observations. The harness checks the API's actual Docker CPU and memory constraints, collects counter-only idle and ramp observations, then starts a 25-second managed sampled-thread-time trace after five seconds at the observed steady workload. It records actual active rooms, attempted commands and completed rounds at trace boundaries. Counters remain active during the capture; when the cgroup v2 interface is available, report usage and throttling deltas and the raw one-core guard is unchanged. The profiling sidecar and volume are removed when the disposable workload ends. No raw trace, counter tags, command arguments or extra stored artifacts are published.

Thread-time stack percentages reflect sampled managed thread time, not proven exclusive on-CPU percentages. Waiting frames may dominate. The trace itself can add overhead, so compare bounded counter-only and trace windows with that caveat, not as perfectly equivalent samples. Trace capture that misses the actual target plateau or has absent counter evidence is marked incomplete. Workload success and diagnostic evidence are reported separately; guard-aborted load remains incomplete even if a useful trace was captured.

### Counter preflight finalization

The first profiling attempt stopped before any players because no probe JSON was produced. Its exit status and precise failure class were not retained, so this does not identify the cause. The pinned 10.0.745401 tool revision `cef304c50763bf24f99566cb31d55540842e7ae9` exposes native `collect --duration` and finalizes its buffered JSON in the exporter Stop routine. Require a same-UID write/read/remove probe on the sidecar output directory, verify its installed version and collector help flags, and run a 12-second no-player native-duration probe. The only external timeout is a longer emergency limit. Require collector exit 0 first, then a nonempty readable parseable JSON document with at least two distinct in-window numerical CPU, heap and thread-pool queue samples. Timeout, argument, attach, write, missing/empty/unreadable output, malformed format, and insufficient samples are distinct bounded reason codes; no raw tool arguments or output are logged. Only a verified probe may start the workload.

The subsequent load counters also use native finite durations (105 seconds for 20 rooms and 135 seconds for 40 rooms) with longer emergency bounds. A short guard-aborted workload may wait for normal counter finalization while the isolated API is still present; post-load observations do not count toward the load or trace windows. Nonzero exit, timeout or missing evidence cannot count as a complete diagnostic, even if a trace was captured. The previously observed absent probe file is not claimed fixed until an actual isolated run demonstrates attachment and completed export.

### Isolated file-limit control

The second actual preflight exited 153 after approximately 259 ms, before any player load, despite successful same-UID, path write, version/help and socket checks. That exit is compatible with Linux SIGXFSZ (128 + signal 25); it is not independently proven to be the collector's signal. A local disposable Linux control with the legacy `ulimit -f 8192` produced a 4,194,304-byte soft/hard limit, a file of exactly 4,194,304 bytes, and exit 153, then removed the file. This verifies the local shell's convention, not the cause of the collector failure or the sidecar's actual result.

On the next explicitly approved opt-in, before creating players in the first isolated container, read the actual file-size limits in bytes from `/proc/self/limits`. A capped nine-MiB synthetic write under the legacy limit records its effective limit, exit and file size, then deletes the temporary file. Run one native-duration no-player collector with the exact same legacy cap, then clean its output, and run one otherwise equivalent no-player collector without the suspected artificial cap. Record both exit codes, effective limits, and whether real samples were validated; distinguish a reproduced low-limit failure with valid normal output from an inconclusive comparison or an unreproduced failure. Exit 153 is reported as file-limit-signal-compatible, not as a proven observed signal unless the process API actually reports it. No collector retry is performed on a failed normal probe.

Normal counter and trace commands preserve their inherited effective limit (which must accommodate the bounded private 64 MiB output tmpfs), no longer apply the suspected low per-process limit, and retain native/outer time limits, sidecar 512 MiB memory, no network, no added capabilities and read-only root filesystem. Raw counters are checked for positive file size no more than 1 MiB before reading, and raw trace for positive size no more than 32 MiB before summary. The temporary directory remains bounded; no raw output or artifacts are published. The 80-player diagnostic may start only after the normal probe's genuine CPU/heap/thread-pool samples are verified; the 160-player stage requires a successful 80-player workload and usable profile and repeats only the normal no-player probe. A successful local synthetic control alone never establishes actual .NET attachment or a CPU hotspot.

## Fixed one-CPU versus two-CPU comparison

The approved comparison is a separate opt-in, not an acceptance-scale trial. Add the exact current-head marker `<!-- isolated-load-cpu-compare:<40-character PR head SHA> -->` to the same-repository #118 PR body on `chore/isolated-load-recovery`; only a new marker on a body-edited event qualifies, and remove it after the job appears. The existing ordinary smoke, staged and profiler triggers remain unchanged. The standard Ubuntu job permits two bounded sequential lanes, with fresh named API/database containers and network for each: 40 rooms × 4 players (160), 40-second ramp, 120-second steady target, identical 512 MiB API memory, local PostgreSQL image and pool limit 30, same built API image and same runner. The only intended resource variable is the API CPU quota of one versus two. No diagnostic sidecar, counter tool, sampled trace, exporter or live service participates.

Before any player setup, verify Docker's actual API NanoCpus and memory, the API and database image IDs, and parse the real cgroup v2 `cpu.max` and `cpu.stat` values. The guard keeps the original quota-relative sustained CPU threshold of 95%: raw Docker CPU ≥95% for one CPU or ≥190% for two. Three consecutive threshold samples, sustained memory/DB lock pressure or missing required telemetry terminate progression. Numeric sample timing records observed active rooms and attempted commands, raw Docker CPU and quota-normalized CPU, cgroup usage/throttled-period/throttled-time deltas, memory and database connection/lock observations. Report observed load and steady windows separately, including aborted windows and actual command denominators, latency p95 counts, recovery/Outbox evidence, and missing measurements. The cgroup utilization uses cumulative usage over actual sample elapsed time and the verified quota; throttled-time and throttled-period deltas are not exclusive CPU-by-method percentages. The client p95 includes the measured commands received, not missing/unattempted commands or browser latency. The application's existing meters are in process; this image has no network exporter, so component meter values are explicitly unavailable and no instrumentation is added. The database and client observations remain separate.

A capacity or clearly measured load-performance abort of the one-CPU control does not suppress the two-CPU lane if isolation, cleanup and integrity are verified; do not proceed after missing safety evidence, integrity/unknown failure, sustained memory/missing-telemetry guard failure or unverified cleanup. Each lane removes only its named disposable containers, their anonymous volumes and network, confirms those resources are gone, and records cleanup before the next lane. A hard timeout, missing report or mismatched runner/image controls invalidates the comparison. Both lanes have the same bounded scenario, not the same realized duration if a guard aborts. Evidence is retained as bounded aggregate job-log JSON checkpoints, with no extra artifact storage. Report workload completion and target compliance separately; neither an incomplete lane nor a successful 160-player isolated run establishes hosted Render capacity.

## Two-CPU short capacity progression

The next explicitly approved trial uses the distinct same-repository PR #118 body marker `<!-- isolated-load-cpu-progress:<40-character PR head SHA> -->`. Add it only after the exact current head passes ordinary smoke and other applicable checks, and remove it after the job appears. The ordinary smoke, one-CPU endurance, profiling and fixed CPU comparison remain separately scoped and unchanged. No automatic higher-load trial starts on regular source commits.

A standard Ubuntu runner has a 25-minute hard timeout. The first isolated lane targets 60 rooms × 4 players (240) with a 60-second ramp and 120 seconds steady. Only if it passes the unchanged resource, workload, latency, deadline, integrity, recovery and cleanup gates may a second fresh lane target 100 rooms × 4 players (400) with a 100-second ramp and 120 seconds steady. Both use two verified CPU cores, 512 MiB API memory, identical application and PostgreSQL images, the same runner, pool cap of 30 and no profiler. Each lane is bounded by seven minutes and the orchestrator reserves at least five minutes outside its job-start-based 20-minute deadline; it does not start a lane if its ramp, steady and setup/recovery/cleanup allowance cannot fit. Any failed gate, missing evidence or unverified cleanup stops progression rather than retrying or raising limits. Failures remain evidence of the measured window, not successful capacity.

The same aggregate evidence and cgroup normalization as the fixed CPU comparison are retained in the job log (no new artifact storage), labeled as progression with its observed active rooms, actual command and recovery denominators, p95 sample counts, resource and cleanup proof. The two workloads are different loads, so their measured duration and latency are not a CPU-quota A/B comparison. Both short plateaus passing would still not establish the required 30-minute endurance, 2–3× spike, browser lobby/render SLO, or capacity on a hosted service. No shared or production service participates.

## Two-CPU receipt latency diagnostics

The next explicitly approved short progression retains the original aggregate command and event latency arrays, p95 gates, traffic shape, resource limits and recovery assertions. Only the separate two-CPU progression lane enables the test-harness diagnostics. Each existing timed receipt is grouped by its allowlisted event name and trigger phase (`ramp` or `steady`). The measured, missing and deliberately untimed deadline-receipt counts reconcile to the original aggregate without changing its denominator or excluding slow receipts. Node's 20 ms-resolution event-loop delay histogram is summarized with counts by phase; it is scheduling evidence, not an isolated SignalR server timer.

The existing sampled disposable PostgreSQL client connection and lock-waiter counts are retained. The same local sample also reads a bounded aggregate count and oldest age of pending non-invalid Outbox rows; these snapshots do not measure lock incidents, acquisition delay, or per-event queue time. The in-process database acquisition metric has no exporter in the image and is explicitly unavailable. The extra read-only query may influence measurements slightly. Diagnostics leave the connection pool and dispatcher configuration unchanged. The separate [Outbox polling change](worker-polling.md) affects the application under test. Compare the same ramp, CPU quota, pool size and latency targets when assessing its effect.

After the workload, bounded local Docker log streaming privately selects only existing sanitized `OutboxMessageDispatched` records from the exact API revision, with fixed event-type allowlist and nonnegative numeric age/duration. Summaries are grouped by server log timestamp in the observed client wall-clock phase windows; the recovery phase is separate from ramp/steady to avoid conflating the held-message drill with routine observations. Age is since message occurrence and dispatch duration begins after claim and includes the handler and commit. No raw logs, IDs, arbitrary labels or payloads are emitted, and any timeout, truncation, missing or invalid observation is explicit. These unpaired distributions are not a correlated server-to-client trace; subtracting independent percentiles or attributing causal delay is invalid. The extra diagnosis does not relax any existing gate or establish endurance, spike, browser or hosted capacity.

## Outbox batch comparison

Use the same-repository draft PR #118 on `chore/isolated-load-recovery` with a fresh body marker `<!-- isolated-outbox-batch:<40-character PR head SHA> -->`. Remove the marker once the job starts. The workflow has read-only permissions and uses disposable loopback services. No production database or hosted instance participates.

The job builds one API image and runs four sequential trials with [Outbox batch limits](worker-polling.md#outbox-batches) of 1, 5, 10 and 20. Each trial starts a fresh PostgreSQL 17 container on the same runner. The workload uses 60 rooms with four players each, a 60-second ramp, 120 seconds of steady play, a 7.5% reconnect cohort, a held Outbox message and an abrupt API restart. API limits are two CPUs, 512 MiB and a connection pool of 30. No spike or 400-player stage runs in this comparison.

After the timed workload, group processed rows by PostgreSQL `xmin` to count rows per final database transaction. In this fresh test database the dispatcher performs the final update. Only aggregate counts enter the report. Require the observed maximum to equal the configured limit. Reject a different image, missing resource samples, missing recovery proof, integrity errors or unverified cleanup before continuing. The job has a 35-minute timeout and a 30-minute execution budget. Each individual trial is bounded to seven minutes.

Read the separate verdict for each size in the job log. A measured latency miss remains visible and allows the next comparison at the same player count. The comparison job requires all four valid measurements and a passing default of 20 (`defaultTargetsPassed`). `allTargetsPassed` additionally requires every size, including the single-message control, to pass. A successful comparison alone does not authorize a larger run. Preserve the same 500 ms command, 2,000 ms event and 5,000 ms transition targets. Use repeated runs before claiming a stable capacity improvement.

### Selecting the default at 240 players

The [first run](https://github.com/nvitomirov/BrainTab.Categories/actions/runs/52542416642/job/162563349018) and [repeat](https://github.com/nvitomirov/BrainTab.Categories/actions/runs/52542416642/job/162573840656) used PR head `8d31e9cd`. Each cell shows the first run followed by the repeat. Event timing starts before the triggering HTTP request and ends when a Node SignalR client receives the event. The transaction counts cover the final updates to processed Outbox rows.

| Limit | Event p95 (ms) | Command p95 (ms) | Transactions | Processed rows |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 2730 / 1730 | 194 / 141 | 5885 / 5931 | 5885 / 5931 |
| 5 | 1120 / 668 | 396 / 226 | 1394 / 1372 | 5913 / 5889 |
| 10 | 634 / 429 | 530 / 291 | 870 / 883 | 5927 / 5908 |
| 20 | 457 / 354 | 393 / 285 | 731 / 831 | 5911 / 5915 |

The original default of 10 exceeded the 500 ms command target in the first run. Both 5 and 20 met every target twice. At 20 the event p95 fell by 83% and 80% relative to single-row dispatch, with 88% and 86% fewer transactions per processed row. Command p95 increased in both runs relative to single-row dispatch. The new default of 20 gave the lowest event p95 in both runs. A smaller limit bounds the number of possible replays more tightly.

Each trial completed 21,610 commands and 258 recoveries without recorded integrity violations. Only one deadline transition was observed per trial. The trials used a fixed order and the single-row baseline varied between runs. These results do not establish long-term or hosted capacity.

### Guarded two-CPU lock diagnosis

A separate exact-source-head PR #118 opt-in uses the same 100 rooms, 600-second ramp,
1,800-second steady target, two CPUs, 512 MiB and connection pool of 30 as the
manual endurance workload, but enforces the existing staged resource guard and
stage assessment. The ordinary smoke, manual spike and other trials remain unchanged.
As soon as an aggregate DB count reports lock waiters, the disposable DB collector attempts a
one-second statement-timeout snapshot of the four oldest waiting client sessions and
up to four reported blocking PIDs per waiter. At most 128 secondary samples are attempted.
It reports only ephemeral PostgreSQL backend PIDs, allowlisted operation/state/wait
labels, transaction/query ages and the associated relative timing and load phase.
A blocker label describes its current or most recent statement, not necessarily the
statement that acquired a lock. A missing or already resolved secondary snapshot is
reported separately and does not replace the original guard observation. The extra
query can modestly extend the sampling cycle; the consecutive-sample guard is not
changed. This is diagnostic attribution, not evidence of a deadlock or a causal
performance improvement. The guarded workload can abort early and remains incomplete
even if a useful diagnostic snapshot was captured. No raw SQL, parameters, identifiers
from game data, or report artifact are published.

The historical lock-roundtrip experiment checks out and verifies the exact source head
rather than the current test-merge revision. This keeps the pre-finite-alphabet game
and original fixed-room workload while investigating the room-lock change. The
ordinary PR CI still tests its merge candidate, and the source-head result must not
be treated as validation of the latest main or the subsequent finite-room workload.
