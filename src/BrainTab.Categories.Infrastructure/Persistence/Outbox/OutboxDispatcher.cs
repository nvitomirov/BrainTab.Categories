using System.Diagnostics;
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

        var eventTypes = _handlers.Keys.ToArray();
        await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow();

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
        var message = messages.SingleOrDefault();
        health?.Succeeded(message is not null);
        if (message is null)
        {
            return false;
        }

        message.AttemptCount++;
        using var activity = new Activity("Outbox.Dispatch").SetIdFormat(ActivityIdFormat.W3C).Start();
        using var scope = logger?.BeginScope(new Dictionary<string, object>
        {
            ["workerName"] = nameof(OutboxWorker),
            ["outboxMessageId"] = message.Id,
            ["outboxEventType"] = message.EventType,
            ["attemptNumber"] = message.AttemptCount
        });
        try
        {
            await DispatchAsync(message, cancellationToken);
            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);

            if (message.LastError is { } code)
                logger?.LogWarning("Outbox dispatch recorded {errorCode}", code);

            return true;
        }
        catch (Exception error) when (reportFailure is not null && !cancellationToken.IsCancellationRequested)
        {
            // Report before leaving the attempt scope. Direct callers still receive the exception.
            reportFailure(error);
            return false;
        }
        finally
        {
            database.Entry(message).State = EntityState.Detached;
        }
    }

    private async Task DispatchAsync(OutboxMessage message, CancellationToken cancellationToken)
    {
        try
        {
            await _handlers[message.EventType].HandleAsync(message.Id, message.Payload, cancellationToken);
        }
        catch (TimeoutException)
        {
            message.NextAttemptAt = clock.GetUtcNow().Add(OutboxRetryPolicy.GetDelay(message.AttemptCount));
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
