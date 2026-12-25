using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

public static class OutboxRetention
{
    public static Task<long> PreviewAsync(CategoriesDbContext database, DateTimeOffset cutoff,
        CancellationToken cancellationToken)
        => database.OutboxMessages.LongCountAsync(message =>
            message.ProcessedAt != null && message.ProcessedAt < cutoff &&
            message.NextAttemptAt == null && message.InvalidAt == null, cancellationToken);
}
