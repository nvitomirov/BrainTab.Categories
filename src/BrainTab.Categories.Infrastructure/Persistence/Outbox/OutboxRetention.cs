using System.Diagnostics;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

public static class OutboxRetention
{
    public static async Task<(int Rows, TimeSpan Duration)> ProcessBatchAsync(CategoriesDbContext database,
        DateTimeOffset cutoff, int batchSize, CancellationToken cancellationToken)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(batchSize, 1);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(batchSize, 500);
        cancellationToken.ThrowIfCancellationRequested();
        var start = Stopwatch.GetTimestamp();
        // One atomic statement per call. No offset or saved cursor can skip
        // a still-locked row on the next pass. No worker invokes this by default.
        var rows = await database.Database.ExecuteSqlInterpolatedAsync($"""
            WITH eligible AS (
                SELECT id FROM outbox_messages
                WHERE processed_at < {cutoff}
                  AND next_attempt_at IS NULL AND invalid_at IS NULL
                ORDER BY processed_at, id
                LIMIT {batchSize}
                FOR UPDATE SKIP LOCKED
            )
            DELETE FROM outbox_messages AS message
            USING eligible
            WHERE message.id = eligible.id
            """, cancellationToken);
        return (rows, Stopwatch.GetElapsedTime(start));
    }

    public static Task<long> PreviewAsync(CategoriesDbContext database, DateTimeOffset cutoff,
        CancellationToken cancellationToken)
        => database.OutboxMessages.LongCountAsync(message =>
            message.ProcessedAt != null && message.ProcessedAt < cutoff &&
            message.NextAttemptAt == null && message.InvalidAt == null, cancellationToken);
}
