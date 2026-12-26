# Pilot objective evaluation

Run the offline evaluator against an isolated load report; it performs no network requests or writes:

```sh
node scripts/evaluate-pilot.mjs load-report.json
```

Exit `0`: all criteria pass for the supplied evidence scope; `2`: known failure; `3`: insufficient evidence; `1`: malformed input or invocation. The JSON result includes the exact build revision, workload conditions, separate scenario decisions, counters, latency percentiles and maxima, sample counts and missing measurements. A passing synthetic fixture is **not** pilot approval.

## Input schema v1

Required top fields: `schemaVersion: 1`, full hexadecimal Git `revision`, `configuration` with numeric nonnegative integer `rooms`, `playersPerRoom`, `durationMs`, `rampMs` (first three positive) and nonempty `scope`, boolean `complete`, and `scenarios`. Each scenario has unique `name`, `complete`, `commands` and `recoveries`, arrays of finite nonnegative milliseconds `commandLatencyMs`, `eventLatencyMs`, `transitionLatencyMs`, `lobbyLatencyMs`, `recoveryLatencyMs`, `missingLatency` counts for the corresponding five fields, and arrays `errors` and `integrityViolations`. Extra fields such as observed concurrency and recovery timings are allowed.

Counters contain integer `expected`, `attempted`, `succeeded`, `timedOut`, `missing`, and `intentionalRejected`. Expected-valid attempts are attempted plus known missing attempts. Timed-out attempts are a subset of attempted and cannot be successful. Deliberate expected rejections are excluded from the denominator and reported separately. Missing command/reconnect samples are reconciled against expected counts, never interpreted as zero latency. For event/transition/lobby collectors, report missing observations including all known expected recipients/transitions. Do not silently omit lost observations.

Rate targets are inclusive at 99%. The nearest-rank p95 thresholds are strictly below 500 ms for commands and 2,000 ms for event receipt. Every deadline transition must be at most 5,000 ms late, and every measured visible lobby at most 3,000 ms. Any known integrity violation fails. Known failures outweigh insufficient evidence. A missing sample, empty eligible set, incomplete scenario, reported unexplained errors or incomplete report prevents an all-clear.

## Evidence scope

`disposable-loopback-node-http-signalr` reports (BE-08) calculate observed rates and show proxy latencies; Node HTTP round-trip is not a server-command boundary, command-to-SignalR receipt is not precisely event creation-to-receipt, client transition observation does not prove commit timing, and room setup is not browser-visible lobby timing. The evaluator marks these four latency objectives insufficient for that scope even if the proxy looks good. This does not conceal known rate or integrity failures. Do not relabel a Node report to obtain a pass.

`pilot-browser-server` is reserved for reports whose producer actually measures the server command boundary, event creation through intended recipient receipt, committed deadline transition, visible lobby on documented good mobile network and complete integrity checks. The producer must establish those conditions; the evaluator validates data shape, not provenance. `synthetic-fixture` verifies decision logic with controlled inputs only, and never sets `pilotAcceptable`. Unknown scopes cannot certify pilot latency objectives. An operator must still compare the observed workload and release criteria, and separately review production readiness.

Fixtures under `tests/fixtures` cover known pass, fail and insufficient data. Run:

```sh
node --test tests/evaluate-pilot.test.mjs
```

No production metric exporter, app behavior or release version is changed.
