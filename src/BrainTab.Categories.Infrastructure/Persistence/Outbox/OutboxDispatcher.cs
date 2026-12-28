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
        => DispatchNextAsync(cancellationToken, null, null);

    internal async Task<bool> DispatchNextAsync(CancellationToken cancellationToken, Action<Exception>? reportFailure,
        WorkerHealth? health)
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
                LIMIT 1
                FOR UPDATE SKIP LOCKED
                """)
            .AsTracking()
            .ToListAsync(cancellationToken);
        var claimMs = Stopwatch.GetElapsedTime(claimStarted).TotalMilliseconds;
        var preClaimMs = Stopwatch.GetElapsedTime(preClaimStarted).TotalMilliseconds;
        var message = messages.SingleOrDefault();
        health?.Succeeded(message is not null);
        if (message is null)
        {
            return false;
        }

        // Occurred-to-claim age includes any intentional retry deferral; it is not just lock/pool wait.
        var queueAgeMs = Math.Max(0, (clock.GetUtcNow() - message.OccurredAt).TotalMilliseconds);
        message.AttemptCount++;
        using var activity = new Activity("Outbox.Dispatch").SetIdFormat(ActivityIdFormat.W3C).Start();
        using var scope = logger?.BeginScope(new Dictionary<string, object>
        {
            ["workerName"] = nameof(OutboxWorker),
            ["outboxMessageId"] = message.Id,
            ["outboxEventType"] = message.EventType,
            ["attemptNumber"] = message.AttemptCount
        });
        var started = Stopwatch.GetTimestamp();
        var committed = false;
        var stage = "publish";
        try
        {
            await DispatchAsync(message, cancellationToken);
            stage = "commit";
            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            committed = true;

            if (message.InvalidAt is not null)
                logger?.LogWarning("{eventName} {errorCode}", "OutboxMessageInvalidated", "outbox_payload_invalid");
            else if (message.NextAttemptAt is { } retry)
                logger?.LogWarning("{eventName} {errorCode} {nextAttemptAt}",
                    "OutboxRetryScheduled", "operation_timeout", retry);
            else
                logger?.LogInformation("{eventName} {ageMs} {durationMs} {transactionOpenMs} {claimMs} {preClaimMs} {queueAgeMs}",
                    "OutboxMessageDispatched", Math.Max(0, (clock.GetUtcNow() - message.OccurredAt).TotalMilliseconds),
                    Stopwatch.GetElapsedTime(started).TotalMilliseconds, transactionOpenMs, claimMs, preClaimMs, queueAgeMs);

            return true;
        }
        catch (Exception error) when (!cancellationToken.IsCancellationRequested)
        {
            logger?.LogError(error, "{eventName} {dispatchStage} {errorCode}", "OutboxDispatchFailed", stage,
                stage == "commit" ? "outbox_commit_failed" : "outbox_publish_failed");
            if (reportFailure is null) throw;
            reportFailure(error);
            return false;
        }
        finally
        {
            GameTelemetry.RecordOutboxDispatch(CommittedOutcome(message, committed), Stopwatch.GetElapsedTime(started));
            database.Entry(message).State = EntityState.Detached;
        }
    }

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
