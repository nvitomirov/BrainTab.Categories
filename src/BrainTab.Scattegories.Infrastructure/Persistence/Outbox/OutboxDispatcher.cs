using Microsoft.EntityFrameworkCore;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Outbox;

public sealed class OutboxDispatcher(
    ScattegoriesDbContext database,
    IEnumerable<IOutboxMessageHandler> handlers,
    TimeProvider clock)
{
    private readonly Dictionary<string, IOutboxMessageHandler> _handlers =
        handlers.ToDictionary(handler => handler.EventType, StringComparer.Ordinal);

    public async Task<bool> DispatchNextAsync(CancellationToken cancellationToken = default)
    {
        if (_handlers.Count == 0)
        {
            return false;
        }

        var eventTypes = _handlers.Keys.ToArray();
        await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow();

        var messages = await database.OutboxMessages
            .FromSql($"""
                SELECT id, event_type, payload, occurred_at, processed_at,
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
        if (message is null)
        {
            return false;
        }

        try
        {
            await DispatchAsync(message, cancellationToken);
            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);

            return true;
        }
        finally
        {
            database.Entry(message).State = EntityState.Detached;
        }
    }

    private async Task DispatchAsync(OutboxMessage message, CancellationToken cancellationToken)
    {
        message.AttemptCount++;
        try
        {
            await _handlers[message.EventType].HandleAsync(message.Id, message.Payload, cancellationToken);
        }
        catch (TimeoutException exception)
        {
            message.NextAttemptAt = clock.GetUtcNow().Add(OutboxRetryPolicy.GetDelay(message.AttemptCount));
            message.LastError = exception.Message;
            return;
        }
        catch (InvalidOutboxMessageException exception)
        {
            message.InvalidAt = clock.GetUtcNow();
            message.NextAttemptAt = null;
            message.LastError = exception.Message;
            return;
        }

        message.ProcessedAt = clock.GetUtcNow();
        message.NextAttemptAt = null;
        message.LastError = null;
    }
}
