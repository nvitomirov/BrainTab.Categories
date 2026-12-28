# Historical telemetry expiry and same-disk recovery (BE-29)

[Monitoring architecture](../architecture.md) · [Monitoring storage failure rehearsal](https://trello.com/c/KCmuIW9L) · [Production monitoring decision](https://trello.com/c/LQ9ZMecV)

The retention policy for logs and traces differs from business data cleanup, and a time
retention policy is not a hard disk quota. Loki's compactor deletes eligible stored chunks
asynchronously. Tempo's compactor expires blocks, not individual span timestamps;
grouping multiple trace ages in a block can delay actual expiry. Missing data at an
unavailable endpoint is not evidence of deletion.

## Disposable verification

Run `node --test tests/telemetry-retention-evidence.test.mjs` and
`node scripts/test-telemetry-retention.mjs` on a clean checkout using Node 24 and Docker.
The dedicated PR workflow performs the same verification, on a randomly named monitoring
project, with isolated loopback listeners and external test-only tmpfs volumes of 16 MiB
for Tempo and 64 MiB for Loki. No existing monitoring volume is used.

The rehearsal seeds synthetic log/trace cohorts with a reference clock and ages 26, 24
and 22 hours. Tempo initially has a 48-hour seed grace. Loki keeps its 24-hour
retention period from ingestion, because Loki 3.5.7 documents retention-period
changes as non-retroactive; its compactor retention is disabled during seeding,
then enabled after all cohorts are persisted and observed. Both stores enforce
24-hour retention, with shortened test compaction, polling and block-flush intervals.
Tempo's historical-ingestion time slack is increased for the disposable probes.
The disposable Loki chunk cache explicitly uses a 30-second embedded TTL and 30-second
default validity, below the 90-second test deletion delay. Loki v3.5.7 independently
defaults the embedded TTL to one hour; changing only default validity is insufficient
when the embedded TTL is nonzero. The rehearsal checks its effective `/config`
values (only allowlisted scalar fields, never full configuration) under seed and
enforcement policies. The existing 24-hour retention period is unchanged. The
previous accelerated test physically deleted the two old chunks but continued to
return the old records until a diagnostic restart; this is consistent with a stale
chunk cache and is not evidence that production retention is broken or that this
correction has already passed.
These are not proposed production settings.
The trace batches are separated until matching stored block metadata exists; every
cohort must be queryable before enforcing retention. The first two cohorts must
then disappear while the newer control remains queryable. The boundary cohort starts
at nominally 24 hours; wall time elapses during ingestion/compaction, so it becomes
older than 24 hours. This is an observed boundary crossing, not a hard promise of
deletion exactly at equality. Compare measured whole-volume and payload-directory sizes
before and after compaction; metadata can increase even while old payloads expire.
Loki query absence and aggregate storage sizes alone do not prove physical deletion of each
individual chunk. The disposable rehearsal also inventories exact schema-v13 synthetic chunk
identities at the persisted seed baseline and after automatic retention. Cohorts are identified
by the decoded filesystem key's from/through millisecond timestamp, with path identities
SHA-256 hashed before logging. Remote index, local active-index and cache identities and counts
are captured separately. Require an unambiguous baseline for all three cohorts, no remaining
expired or boundary objects (including replacement objects with the same age), and the same
retained control identity. Failed inventory reads remain unknown. Broad and narrow historical queries must both establish the persisted seed baseline
and both prove expiration while retaining the control. Capture numeric chunk,
index and result cache entries requested, found and stored at the seed baseline,
first observed physical deletion, and end of the bounded observation. Missing stats
are unknown, not zero. Record elapsed physical deletion and compare Loki container ID
and start time from enforcement readiness through final acceptance. If old objects are
absent but broad queries still return old logs, a bounded restart of the disposable Loki alone
provides diagnostic query/inventory evidence. It never upgrades failed automatic retention to
a pass, and no chunks, indexes, caches or WAL files are manually deleted. The rehearsal reports
allowlisted, aggregated compactor metric
families and a metric-availability flag; missing metrics are not zero, do not prove
compaction ran, and cannot substitute for cohort acceptance.

The same active Tempo service is then subjected to an actual ENOSPC fill on its
16 MiB tmpfs only. Release the test filler file, require a fresh trace to be queryable
and a fresh persisted block on the same storage with unchanged container start time.
Report observed acceptance, read availability, loss observation and elapsed recovery;
an absent trace on one query is not proof of permanent loss. Game recovery, outbox
drain and integrity are verified separately in OBS-16. The collector smoke independently
checks a harmless positive control, forbidden markers, bounded dimensions and
independence of synthetic metric totals from trace sampling.

If any historical cohort was not first accepted and queryable, a store is unavailable,
or metadata does not show the expected age separation, report the test as incomplete,
not expired. Do not wait unboundedly or reduce the 24-hour policy to claim a pass.

Background: [Loki 3.5.7 embedded cache defaults](https://github.com/grafana/loki/blob/v3.5.7/pkg/storage/chunk/cache/embeddedcache.go),
[Loki 3.5.7 cache construction](https://github.com/grafana/loki/blob/v3.5.7/pkg/storage/chunk/cache/cache.go),
[Loki 3.5.7 retention](https://github.com/grafana/loki/blob/v3.5.7/docs/sources/operations/storage/retention.md),
[Tempo 2.9 ingester](https://github.com/grafana/tempo/blob/v2.9.0/modules/ingester/config.go),
[Tempo 2.9 storage configuration](https://github.com/grafana/tempo/blob/v2.9.0/tempodb/config.go)
and [Tempo WAL historical range slack](https://github.com/grafana/tempo/blob/v2.9.0/tempodb/wal/wal.go).

## Environment boundaries and decisions

| Environment | Retention, quotas and access | Status |
| --- | --- | --- |
| Local Compose (current) | Loki and Tempo 24h; Prometheus 24h and 512 MiB retention target, not a hard filesystem bound. The optional Collector uses bounded synthetic labels and 100% synthetic trace sampling. Grafana local admin credentials, loopback. | Existing local config; do not treat as production policy. |
| Disposable rehearsal | 24h enforced after Tempo seed grace and Loki compactor enablement; 16 MiB Tempo/64 MiB Loki tmpfs hard limits, three bounded age cohorts. Synthetic identifiers/answers only. | Test only. |
| Hosted test/pilot | Proposed: start at 24h log/trace retention, a small operator-approved fixed telemetry budget/disk with warning at 80%; separate trace sampling from always-counted aggregate metrics. Only authorized operators may read diagnostics. Confirm provider-specific storage/retention, cardinality limits and access roles in OBS-17. | Pending explicit owner decision; hosted export remains disabled. |
| Production | Collect measured daily bytes and ingestion/label counts in a controlled pilot before proposing retention, storage budget, trace sample rate and access groups. Require explicit retention/access approval, retention evidence, quota/alert and deletion verification. | Not selected or activated. |

Do not include answer text, room codes, names, addresses or tokens in telemetry. The local
collector allowlist controls bounded keys/values but does not itself enforce a full
production cardinality budget. Keep worker/state/event dimensions finite, prohibit
per-player or room labels, and report unknown/missing signals separately from genuine zero.
No synthetic direct retention probe proves a production access role, storage quota, or
private-data absence through every future export path. Hosted rollout and policy decisions
remain separately authorized.
