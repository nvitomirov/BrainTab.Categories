# Business data retention and replay decision (BE-28)

[Current data model](09-postgresql-er.md) · [Command retry contract](../05-sequences/16-command-retry.md) · [BE-11 existing outbox primitives](https://trello.com/c/DNvUgUHb)

**Status: decision required. No production period, cutoff or automatic cleanup is
authorized.** This plan does not change the database schema, command API, runtime
defaults, existing data, or outbox schedules. All test timestamps are synthetic.

## Records and dependency order

| Category | Current behavior and protected state | Owner decision required |
| --- | --- | --- |
| Rooms, memberships, rounds, submissions, reviews, scores/results | Active room state and unfinished transitions always protected. Finalized game history currently retained. | Choose purpose and retention after close, decide whether aggregate results can be anonymized; product/data owner and database administrator approve dependency order and recovery evidence. |
| Sessions | Renewal advances expiry. Expiration is authentication state, not automatic eligibility to remove profile, memberships or receipts. | Approve expired-session cleanup separately; security owner confirms session validity and privacy constraints. |
| Profiles | Referenced by memberships, scores and receipts. Current receipt participant foreign key cascades on profile deletion. | Determine profile privacy/anonymization and preservation of legitimate historical results and replay records. |
| Command receipts | Retain indefinitely while participant exists. No recorded creation timestamp or finite age rule. Receipts contain request hash and serialized original result, which may be private. | Approve finite replay protocol, timestamp migration strategy, receipt/tombstone retention and privacy policy before deleting any receipt. |
| Outbox messages | Existing read-only preview and manual bounded batch method use explicit UTC cutoff, strictly older processed messages, no scheduled retry or invalid marker. Nothing automatically invokes deletion. | Retain pending, retrying, quarantined and unresolved messages; choose approved processed retention and operational handling of messages still associated with active workflows. |

Before designing cleanup, inventory actual foreign-key dependencies at the selected
revision. Protect active rooms and valid sessions, undecided reviews, pending or scheduled
outbox deliveries, invalid/quarantined records, and any replay protection needed for
receipts. A candidate preview must distinguish these exclusions and include rows,
dependency counts and UTC cutoff. For any eventual approved completed-room cleanup,
remove or anonymize leaf data (answers, reviews, round scores) only when permitted,
then rounds and membership references before parent room/profile records, checking
actual cascades and receipt dependencies. Do not silently cascade in order to meet a
storage quota. Stop on unexpected dependencies, locks, interrupted batches or
insufficient compatibility evidence. Reuse the same cutoff after restart and report
actual versus expected rows and duration; never treat a zero batch as proof that
locked candidates are absent.

## Replay protocol decision matrix

The actual `room_command_receipts` migration contains participant ID, command ID,
request hash and original result, not a reliable recorded timestamp. The current
UUID is not an age signal. The API serializes by participant, looks up a receipt
before invoking the command handler, and returns the original result for equal
input. A different request with the same participant and command ID conflicts.
The same UUID for a different participant is not authorization to disclose the
other participant's receipt or private draft.

| Situation | Existing behavior | Required future decision and safe default |
| --- | --- | --- |
| Known receipt, matching request, just before proposed cutoff | Replay original result; do not mutate current game. | Keep replay. Define exact inclusive/exclusive boundary before introducing a finite rule. |
| Known receipt, matching request, at/after proposed cutoff | Still replay; no age metadata or rule exists. | A finite rule must explicitly reject or return a defined expired response without invoking command handler. A rejected command must never expose another player's result. Until approved, keep indefinite replay. |
| Known receipt, different request hash | Conflict before mutation. | Preserve conflict and participant scope. |
| Existing legacy receipt with unknown age | Replay for matching input. | Do not invent a timestamp; preserve until migration/backfill and compatibility rules are explicitly approved. |
| Missing receipt with same old UUID | Handler sees a new command; UUID alone cannot establish when it was issued. | Do not delete receipts while this risk exists. A durable participant-scoped tombstone or server-issued/validated admission protocol is required before any bounded receipt removal can be safe. |
| Expired session | Authentication denies the operation. | Authentication expiry is not receipt expiry. Preserve identity and privacy rules. |

A possible future implementation would add nullable server-recorded timestamp
metadata for new receipts, preserve legacy unknowns, enforce an owner-approved
boundary before returning a known receipt or invoking a handler, and retain a
minimal tombstone/admission record so a deleted receipt cannot result in a second
mutation. Review backwards compatibility, concurrent requests, crash recovery,
replay scope, cleanup dependencies and ability to rotate without exposing raw
answers. This is a design alternative, not a committed storage or API choice.
No finite period can be safely selected from test durations or deployment cadence.

## Characterization (no new policy)

The isolated integration test `ExistingReceiptReplaysBeforeAtAfterSyntheticBoundaryWithoutReapplyingDraft`
uses a synthetic ten-second **observation** window and test clock just before, at,
and just after it. All matching retries must still replay the original receipt
under current server behavior, not reapply the older edit, expose it to the peer
or increase receipt count. It recreates the API against the same disposable DB;
a conflicting request ID remains rejected, while a peer using the same UUID for its own
answer gets its own distinct receipt and cannot overwrite the owner's draft. It does
**not** prove an implemented
finite cutoff.

`OutboxPreviewAcrossContextsPreservesRowsAndExcludesProtectedCandidates` inserts
seven synthetic rows: two completed strictly before cutoff, one at cutoff, one
after cutoff, one pending, one old processed row with a future retry marker and one
quarantined. The intentionally contradictory processed/retry-marker fixture ensures
the exclusion predicate is tested independently of processed status. The existing
preview must count two, stable ordering must be oldest first, and a rolled-back
read transaction followed by a new context must produce the same count/order
without deleting any row. The test reports elapsed preview/read duration. It is
not a new cleanup executor. Existing BE-11 integration tests separately exercise
atomic batches and restart/rollback solely in disposable databases; no scheduled
cleanup is enabled.

Required owner decisions remain open: approved retention and responsible role per
record class, exact replay boundary, safe legacy admission/tombstone policy,
privacy deletion/anonymization behavior, and operational rollout/rollback. Do not
mark BE-28 complete until these are agreed and the resulting server behavior is
implemented and verified under separately approved scope.
