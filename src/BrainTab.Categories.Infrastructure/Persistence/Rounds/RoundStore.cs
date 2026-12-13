using System.Text.Json;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public sealed class RoundStore(DbContextOptions<CategoriesDbContext> options) : IRoundStore, IRoundReviewReader
{
    public async Task<Round?> LoadAsync(Guid roundId, CancellationToken cancellationToken = default)
    {
        await using var database = new CategoriesDbContext(options);
        return await database.Rounds.AsNoTracking().AsSplitQuery()
            .SingleOrDefaultAsync(round => round.Id == roundId, cancellationToken);
    }

    public async Task<RoundReviewStarted?> UpdateAsync(
        Guid roundId,
        Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(update);

        await using var database = new CategoriesDbContext(options);
        await using var transaction = await database.Database.BeginTransactionAsync(
            System.Data.IsolationLevel.ReadCommitted, cancellationToken);

        if (!await LockAsync(database, roundId, cancellationToken))
        {
            throw new KeyNotFoundException($"Round {roundId} does not exist.");
        }

        var review = await ApplyLockedUpdateAsync(database, roundId, update, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return review;
    }

    internal static async Task<bool> LockAsync(CategoriesDbContext database, Guid roundId,
        CancellationToken cancellationToken)
    {
        // Load the aggregate after taking the lock so waiting writers read the latest submissions.
        var lockedRounds = await database.Database.SqlQuery<Guid>($"""
            SELECT id
            FROM rounds
            WHERE id = {roundId}
            FOR UPDATE
            """).ToListAsync(cancellationToken);
        return lockedRounds.Count != 0;
    }

    internal static async Task<RoundReviewStarted?> ApplyLockedUpdateAsync(
        CategoriesDbContext database,
        Guid roundId,
        Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken)
    {
        var round = await database.Rounds.AsTracking().AsSplitQuery()
            .SingleAsync(round => round.Id == roundId, cancellationToken);
        var review = update(round);
        if (review is not null)
        {
            database.OutboxMessages.Add(new OutboxMessage
            {
                Id = Guid.NewGuid(),
                EventType = nameof(RoundReviewStarted),
                Payload = JsonSerializer.Serialize(review, JsonSerializerOptions.Web),
                OccurredAt = review.ReviewStartedAt.ToUniversalTime()
            });
        }

        await database.SaveChangesAsync(cancellationToken);
        return review;
    }
}
