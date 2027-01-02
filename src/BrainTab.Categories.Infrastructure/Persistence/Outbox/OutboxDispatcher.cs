using System.Diagnostics;
using BrainTab.Categories.Application.Diagnostics;
using BrainTab.Categories.Infrastructure.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

public sealed class OutboxDispatcher(
    CategoriesDbContext database,
    IEnumerable<IOutboxMessageHandler> handlers,
    TimeProvider clock,
    ILogger<OutboxDispatcher>? logger = null)
{
    private readonly Dictionary<string, IOutboxMessageHandler> _handlers =
        handlers.ToDictionary(handler => handler.EventType, StringComparer.Ordinal);

    public Task<bool> DispatchNextAsync(CancellationToken cancellationToken = default)
        => DispatchBatchAsync(cancellationToken, null, null, 1);

    internal async Task<bool> DispatchBatchAsync(CancellationToken cancellationToken, Action<Exception>? reportFailure,
        WorkerHealth? health, int batchSize)
    {
        if (_handlers.Count == 0)
        {
            health?.FailPendingPoll();
            return false;
        }

        var preClaimStarted = Stopwatch.GetTimestamp();
        var now = clock.GetUtcNow();
        var eventTypes = _handlers.Keys.ToArray();
        var transactionStarted = Stopwatch.GetTimestamp();
        await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);
        // Includes connection acquisition/open and transaction begin, not isolated pool wait.
        var transactionOpenMs = Stopwatch.GetElapsedTime(transactionStarted).TotalMilliseconds;

        var claimStarted = Stopwatch.GetTimestamp();
        var messages = await database.OutboxMessages
            .FromSql($"""
                SELECT id, event_type, payload, trace_parent, occurred_at, processed_at,
                       attempt_count, next_attempt_at, last_error, invalid_at
                FROM outbox_messages
                WHERE processed_at IS NULL AND invalid_at IS NULL
                  AND (next_attempt_at IS NULL OR next_attempt_at <= {now})
                  AND event_type = ANY ({eventTypes})
                ORDER BY occurred_at, id
                LIMIT {batchSize}
                FOR UPDATE SKIP LOCKED
                """)
            .AsTracking()
            .ToListAsync(cancellationToken);
        var claimMs = Stopwatch.GetElapsedTime(claimStarted).TotalMilliseconds;
        var preClaimMs = Stopwatch.GetElapsedTime(preClaimStarted).TotalMilliseconds;
        health?.Succeeded(messages.Count != 0);
        if (messages.Count == 0) return false;

        var claimedAt = clock.GetUtcNow();
        var started = new long[messages.Count];
        var attempted = 0;
        var completed = 0;
        var committed = false;
        var publishFailed = false;
        try
        {
            // Keep the claim order. No two sends share a handler concurrently.
            foreach (var message in messages)
            {
                cancellationToken.ThrowIfCancellationRequested();
                message.AttemptCount++;
                started[attempted++] = Stopwatch.GetTimestamp();
                using var activity = new Activity("Outbox.Dispatch").SetIdFormat(ActivityIdFormat.W3C).Start();
                using var scope = AttemptScope(message);
                try
                {
                    await DispatchAsync(message, cancellationToken);
                }
                catch (Exception error) when (!cancellationToken.IsCancellationRequested)
                {
                    logger?.LogError(error, "{eventName} {dispatchStage} {errorCode}",
                        "OutboxDispatchFailed", "publish", "outbox_publish_failed");
                    if (reportFailure is null) throw;
                    // Keep the failed row pending and commit only the successful prefix.
                    database.Entry(message).State = EntityState.Detached;
                    reportFailure(error);
                    publishFailed = true;
                    break;
                }

                completed++;
                // Persist a retry deadline or quarantine before touching more rows.
                if (message.NextAttemptAt is not null || message.InvalidAt is not null) break;
            }

            if (completed == 0) return false;
            try
            {
                await database.SaveChangesAsync(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                committed = true;
            }
            catch (Exception error) when (!cancellationToken.IsCancellationRequested)
            {
                using var scope = AttemptScope(messages[completed - 1]);
                logger?.LogError(error, "{eventName} {dispatchStage} {errorCode}",
                    "OutboxDispatchFailed", "commit", "outbox_commit_failed");
                if (reportFailure is null) throw;
                reportFailure(error);
                return false;
            }

            var finished = Stopwatch.GetTimestamp();
            var committedAt = clock.GetUtcNow();
            for (var i = 0; i < completed; i++)
            {
                var message = messages[i];
                using var scope = AttemptScope(message);
                if (message.InvalidAt is not null)
                    logger?.LogWarning("{eventName} {errorCode}", "OutboxMessageInvalidated", "outbox_payload_invalid");
                else if (message.NextAttemptAt is { } retry)
                    logger?.LogWarning("{eventName} {errorCode} {nextAttemptAt}",
                        "OutboxRetryScheduled", "operation_timeout", retry);
                else
                    logger?.LogInformation("{eventName} {ageMs} {durationMs} {transactionOpenMs} {claimMs} {preClaimMs} {queueAgeMs}",
                        "OutboxMessageDispatched", Math.Max(0, (committedAt - message.OccurredAt).TotalMilliseconds),
                        Stopwatch.GetElapsedTime(started[i], finished).TotalMilliseconds, transactionOpenMs,
                        claimMs, preClaimMs, Math.Max(0, (claimedAt - message.OccurredAt).TotalMilliseconds));
            }
            return !publishFailed;
        }
        finally
        {
            for (var i = 0; i < attempted; i++)
                GameTelemetry.RecordOutboxDispatch(CommittedOutcome(messages[i], committed && i < completed),
                    Stopwatch.GetElapsedTime(started[i]));
            foreach (var message in messages)
                database.Entry(message).State = EntityState.Detached;
        }
    }

    private IDisposable? AttemptScope(OutboxMessage message) =>
        logger?.BeginScope(new Dictionary<string, object>
        {
            ["workerName"] = nameof(OutboxWorker),
            ["outboxMessageId"] = message.Id,
            ["outboxEventType"] = message.EventType,
            ["attemptNumber"] = message.AttemptCount
        });

    internal static string CommittedOutcome(OutboxMessage message, bool committed)
        => !committed ? "failure" :
            message.InvalidAt is not null ? "invalid" :
            message.NextAttemptAt is not null ? "retry" : "success";

    private async Task DispatchAsync(OutboxMessage message, CancellationToken cancellationToken)
    {
        try
        {
            await _handlers[message.EventType].HandleAsync(message.Id, message.Payload, cancellationToken);
        }
        catch (TimeoutException)
        {
            var retryAt = clock.GetUtcNow().Add(OutboxRetryPolicy.GetDelay(message.AttemptCount));
            // PostgreSQL stores microseconds. Log the same timestamp that the next poll will read.
            message.NextAttemptAt = retryAt.AddTicks(-(retryAt.Ticks % TimeSpan.TicksPerMicrosecond));
            message.LastError = "operation_timeout";
            return;
        }
        catch (InvalidOutboxMessageException)
        {
            message.InvalidAt = clock.GetUtcNow();
            message.NextAttemptAt = null;
            message.LastError = "outbox_payload_invalid";
            return;
        }

        message.ProcessedAt = clock.GetUtcNow();
        message.NextAttemptAt = null;
        message.LastError = null;
    }
}
