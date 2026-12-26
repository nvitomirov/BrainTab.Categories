using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

public static class OutboxRetention
{
    public static Task<(int Rows, TimeSpan Duration)> ProcessBatchAsync(CategoriesDbContext database,
        DateTimeOffset cutoff, int batchSize, CancellationToken cancellationToken)
        => throw new NotImplementedException();

    public static Task<long> PreviewAsync(CategoriesDbContext database, DateTimeOffset cutoff,
        CancellationToken cancellationToken)
        => database.OutboxMessages.LongCountAsync(message =>
            message.ProcessedAt != null && message.ProcessedAt < cutoff &&
            message.NextAttemptAt == null && message.InvalidAt == null, cancellationToken);
}
