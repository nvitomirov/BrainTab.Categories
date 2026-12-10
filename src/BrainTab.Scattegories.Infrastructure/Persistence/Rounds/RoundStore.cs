using System.Text.Json;
using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Domain.Rounds;
using BrainTab.Scattegories.Domain.Rounds.Events;
using BrainTab.Scattegories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Rounds;

public sealed class RoundStore(DbContextOptions<ScattegoriesDbContext> options) : IRoundStore
{
    public async Task<RoundReviewStarted?> UpdateAsync(
        Guid roundId,
        Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(update);

        await using var database = new ScattegoriesDbContext(options);
        await using var transaction = await database.Database.BeginTransactionAsync(
            System.Data.IsolationLevel.ReadCommitted, cancellationToken);

        // Load the aggregate after taking the lock so waiting writers read the latest submissions.
        var lockedRounds = await database.Database.SqlQuery<Guid>($"""
            SELECT id
            FROM rounds
            WHERE id = {roundId}
            FOR UPDATE
            """).ToListAsync(cancellationToken);
        if (lockedRounds.Count == 0)
        {
            throw new KeyNotFoundException($"Round {roundId} does not exist.");
        }

        var review = await ApplyLockedUpdateAsync(database, roundId, update, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return review;
    }

    internal static async Task<RoundReviewStarted?> ApplyLockedUpdateAsync(
        ScattegoriesDbContext database,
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
