# Worker polling and wake-up options

## MVP decision

`OutboxWorker` and `RoundExpirationWorker` use independent exponential backoff. PostgreSQL remains the source of pending work. API pods do not need to coordinate polling.

Each worker tracks idle time separately.

1. Check immediately at startup. Start the inactivity timer and use a one-second polling interval.
2. On finding work, reset the timer and interval immediately. Continue draining eligible work without waiting between items.
3. Only `OutboxWorker` rechecks an empty queue after 100 ms for the first 15 seconds since its last committed dispatch. Each new dispatch restarts the window. At 15 seconds, empty checks return to the one-second delay. This adds up to 150 short waits per uninterrupted 15-second window. It reduces the delay between bursts while increasing empty database queries. It does not accelerate a continuously nonempty queue.
4. After 60 seconds of successful empty checks, wait two seconds. After the next empty checks, wait four seconds, then five seconds. Keep the five-second cap until work is found.
5. A worker failure ends the short recheck window and resets the delay to one second. Per-message retry deadlines and invalid message handling remain unchanged.

At the cap, two idle workers perform about 34,560 checks per day per pod, down from 172,800 (80%). Multiply both figures by the number of running pods. These estimates exclude warm-up and transaction overhead. Actual cost savings depend on database usage and billing.

## Outbox batches

The hosted Outbox worker reads `Outbox:BatchSize` at startup. It [defaults to 20](29-isolated-load-harness.md#selecting-the-default-at-240-players) and accepts integers from 1 through 20. Set `Outbox__BatchSize=1` in the environment to use the single-message control. Invalid values stop worker creation. The public `DispatchNextAsync` API still handles one row.

Each poll claims up to the limit in `occurred_at, id` order with `FOR UPDATE SKIP LOCKED`. It processes a partial batch immediately and sends its messages sequentially. One call to save changes and one transaction commit cover the completed rows. Other dispatchers skip locked rows. This preserves order within a claim but does not guarantee global ordering between processes or across retries.

A timeout schedules a retry. An invalid payload is quarantined. Either outcome ends the batch and commits that outcome and any successful prefix. Later rows become eligible again when the locks are released. An unexpected publisher exception leaves the failed row and remaining rows pending, saves prior successful rows and triggers the worker failure delay. Cancellation before commit or a failed transaction can cause a later attempt to resend already published messages with their original event IDs. Consumers must tolerate duplicate delivery. SignalR delivery and the database commit cannot be made atomic by batching.

Larger batches can hold locks longer and increase the number of events replayed after a crash. Queue age ends at the shared claim. Each successful message's duration covers the start of its send through the shared commit, including any later sends in that batch. Do not sum these overlapping durations. Compare the [isolated trials](29-isolated-load-harness.md#outbox-batch-comparison) before adjusting the limit.

## Player impact

Creating a room does not interrupt a sleeping worker. The first eligible event may wait almost five seconds before discovery. A running round can also produce empty checks for over a minute before its deadline. A five-second polling interval leaves no margin for processing within the five-second review target.

The delays can accumulate. If a round expires just after a scan and the outbox polls just before the transition commits, players may wait nearly ten seconds plus processing and network time. Measure both stages separately. A retry can also run late when its scheduled time falls between polls.

## Options

| Approach | Wake-up and latency | Multiple pods | Cost and recovery |
|---|---|---|---|
| Exponential backoff (MVP) | Discover work at the next poll. Lowest implementation complexity. | Each pod polls independently. | Idle checks scale with pod count. Polling recovers pending work after restart. |
| Backoff with a local signal | After commit, interrupt the local wait on room creation or round start. Other events still wait for polling. | Only workers in the signaling process wake immediately. | Small in-memory change. Keep polling for missed signals and other writers. |
| PostgreSQL `LISTEN/NOTIFY` | Notify listeners on commit for new messages or changed deadlines. | All subscribed pods can wake and compete for the same rows. | Maintain listener connections, resubscribe and scan after reconnect. Broadcasts can increase reads. |
| Redis Pub/Sub | Publish a wake-up after commit for new messages or changed deadlines. | All subscribed pods can wake together. | Operate Redis and subscriptions. Poll to recover from disconnects or failure between commit and publish. |

For every option, keep transactional row claiming and check elapsed deadlines even when no new writes occur. Worker wake-up and SignalR delivery across pods are separate concerns.

## Production evaluation

For the [post-MVP task](23-development-phases.md), compare equivalent traffic windows before and after rollout. Record empty checks, database CPU and query time, retry lag, and events missing at connected clients. Split results by pod count and by first activity after at least 60 seconds of worker inactivity versus sustained activity.

Measure deadline to committed review start, event creation to client receipt, and deadline to visible review. Report p50, p95, p99 and maximum delay. Reproduce slow cases with synthetic rooms in [staging](26-load-and-recovery.md), including a long lobby wait, a quiet round, a restart and concurrent pods.

Keep backoff if idle load falls and [pilot objectives](../../observability/service-level-objectives.md) hold. Investigate any review transition over five seconds late or event propagation p95 at or above two seconds, including in the first-activity group. If polling explains the delay, test a shorter cap and local signals first. Compare distributed signals if delays persist across pods or repeated polling dominates database load. Record the latency improvement and database cost for each tested option.
