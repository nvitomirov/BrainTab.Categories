# Final countdown after the first submission

**Status** — Proposed for post-MVP. The current [round lifecycle](11-round-lifecycle.md) keeps the original deadline and opens review when everyone has submitted or time expires.

## Rule

Allow a host to configure an optional positive duration before starting the game. A missing value disables the feature for existing rooms. Copy the setting into each round when it starts. The suggested pilot value is 15 seconds, subject to playtesting.

Only the first successful submission can shorten a round. The server uses the time captured after locking the round. If everyone has submitted, start review immediately. Otherwise calculate the effective deadline using the earlier of the two timestamps below.

```text
effectiveEndsAt = min(currentEndsAt, firstSubmittedAt + finalCountdownDuration)
```

For a 90-second round with a 15-second countdown, times below are seconds since the round began.

| Event | Effective deadline | Outcome |
|---|---|---|
| First submission at 35 | 50 | 15 seconds remain |
| Another submission at 40 | 50 | 10 seconds remain |
| Last player submits at 45 | Review at 45 | Cancel remaining entry time |
| First submission at 85 in a fresh round | 90 | Keep the shorter remaining time |
| First submission at 90 | 90 | Reject the late submission and expire the round |
| No submissions | 90 | Review the saved drafts at expiry |

## Implementation sequence

1. **Configuration and storage.** Add a nullable duration to room settings and persist a per-round copy. Retain the original deadline for auditing. Use the existing indexed `ends_at` as the effective cutoff for saves, submissions and the expiration worker. Backfill existing rounds without changing their deadlines.
2. **Domain.** Evaluate the rule inside `Round` under the existing row lock. Determine the first submission from persisted `SubmittedAt` values, including when two players submit at the same instant. Apply the deadline once. A replay returns its original receipt. Later submissions never reset the clock.
3. **Transaction.** Persist the submission, deadline, room version, command receipt and outbox messages atomically. Increment the shared version once. Emit `FinalCountdownStarted` only if the deadline actually moved earlier and the round is still accepting answers. Keep the existing `AnswersSubmitted` event. A final submission goes directly to `RoundReviewStarted`.
4. **API and client.** Keep the submit request unchanged. Expose the effective `round.endsAt` and a countdown indicator in snapshots. Treat the countdown as a timed substate of `answering` so clients can continue using the same save and submit routes. A dedicated phase would require a coordinated contract change. The new room event includes `eventId`, `roomId`, `roundId`, `roomVersion` and `endsAt`. Refresh the snapshot on reconnect and on newer versions. Events sharing a version must lead to the same complete snapshot.
5. **UX.** Show the shortened time to everyone and announce the change once. Keep submitted players locked. Preserve drafts for other players until the server deadline. At expiry stop pending edits, refresh the room and display the active review category.

## Acceptance and rollout

- Use a controlled clock to cover disabled configuration, shortening, equality, less time remaining, zero time remaining and early completion.
- Race two first submissions, a save at the boundary, a retried request and the expiration worker. Assert at most one shortening, one review transition and no extra version on replay.
- Simulate a failed outbox write. Confirm the receipt, submission, version and deadline roll back together.
- Verify room isolation, reordered events, reconnection, server restart and stale snapshots with two sessions. Confirm no answer text leaves the room through notifications.
- Deploy with the setting disabled. Measure late-save conflicts and the delay from the effective deadline to review. To roll back, disable the option for new rounds and honor already committed deadlines.

[Documentation index](../00-index.md)
