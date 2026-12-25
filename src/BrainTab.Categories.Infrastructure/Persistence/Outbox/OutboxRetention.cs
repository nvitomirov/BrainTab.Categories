namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

public static class OutboxRetention
{
    public static Task<long> PreviewAsync(CategoriesDbContext database, DateTimeOffset cutoff,
        CancellationToken cancellationToken)
        => throw new NotImplementedException();
}
