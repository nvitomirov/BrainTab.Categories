using BrainTab.Categories.Application.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

internal sealed class RoundExpirationWorker(
    IServiceScopeFactory scopeFactory,
    TimeProvider clock,
    ILogger<RoundExpirationWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var worker = logger.BeginScope(new Dictionary<string, object> { ["workerName"] = nameof(RoundExpirationWorker) });
        try
        {
            var backoff = new PollingBackoff(clock);
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1), clock);
            do
            {
                TimeSpan interval;
                try
                {
                    var foundWork = await ExpireDueRoundsAsync(stoppingToken);
                    interval = foundWork ? backoff.Reset() : backoff.OnEmpty();
                }
                catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
                {
                    logger.LogError(exception, "Could not scan for expired rounds with {errorCode}", "round_scan_failed");
                    interval = backoff.Reset();
                }

                if (timer.Period != interval)
                {
                    timer.Period = interval;
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal shutdown.
        }
    }

    private async Task<bool> ExpireDueRoundsAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var options = scope.ServiceProvider.GetRequiredService<DbContextOptions<CategoriesDbContext>>();
        var cutoff = clock.GetUtcNow();
        DueRound? after = null;

        await using (var snapshotDatabase = new CategoriesDbContext(options))
        {
            var snapshot = await snapshotDatabase.Database.SqlQuery<RoundBacklog>($"""
                SELECT COUNT(*)::bigint AS "Count",
                       MIN(COALESCE(round.review_ends_at, round.ends_at)) AS "OldestDeadline"
                FROM rounds AS round JOIN rooms AS room ON room.id = round.room_id
                WHERE ((round.review IS NULL AND round.ends_at <= {cutoff})
                    OR round.review_ends_at <= {cutoff}
                    OR (round.review_completed_at IS NOT NULL AND round.scored_at IS NULL))
                  AND room.status = 'InGame'
                  AND EXISTS (SELECT 1 FROM round_categories WHERE round_id = round.id)
                """).SingleAsync(cancellationToken);
            GameTelemetry.SetRoundBacklog(snapshot.Count,
                snapshot.OldestDeadline is null ? TimeSpan.Zero : cutoff - snapshot.OldestDeadline.Value);
        }

        while (true)
        {
            await using var database = new CategoriesDbContext(options);
            await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);

            // Rounds created before the start snapshot migration have no review categories.
            var claimed = await database.Database.SqlQuery<DueRound>($"""
                SELECT round.id AS "Id", COALESCE(round.review_ends_at, round.ends_at) AS "EndsAt"
                FROM rounds AS round JOIN rooms AS room ON room.id = round.room_id
                WHERE ((round.review IS NULL AND round.ends_at <= {cutoff})
                    OR round.review_ends_at <= {cutoff}
                    OR (round.review_completed_at IS NOT NULL AND round.scored_at IS NULL))
                  AND ({after?.EndsAt}::timestamptz IS NULL
                       OR (COALESCE(round.review_ends_at, round.ends_at), round.id) > ({after?.EndsAt}, {after?.Id}))
                  AND room.status = 'InGame'
                  AND EXISTS (SELECT 1 FROM round_categories WHERE round_id = round.id)
                ORDER BY COALESCE(round.review_ends_at, round.ends_at), round.id
                LIMIT 1
                FOR UPDATE OF room, round SKIP LOCKED
                """).ToListAsync(cancellationToken);
            var candidate = claimed.SingleOrDefault();
            if (candidate is null)
            {
                return after is not null;
            }

            // Advance past a failed round for this scan so later deadlines can still be processed.
            after = candidate;
            using var roundScope = logger.BeginScope(new Dictionary<string, object> { ["roundId"] = candidate.Id });
            try
            {
                await RoundStore.ApplyLockedUpdateAsync(
                    database, candidate.Id, round => round.GetCurrentReview() is null
                        ? round.Expire(clock.GetUtcNow())
                        : round.AdvanceReview(clock.GetUtcNow()), cancellationToken, clock.GetUtcNow());
                await transaction.CommitAsync(cancellationToken);
                GameTelemetry.RecordRoundTransition(clock.GetUtcNow() - candidate.EndsAt);
            }
            catch (Exception exception) when (!cancellationToken.IsCancellationRequested)
            {
                logger.LogError(exception, "Could not expire round {RoundId} with {errorCode}", candidate.Id, "round_transition_failed");
            }
        }
    }

    private sealed record DueRound(Guid Id, DateTimeOffset EndsAt);
    private sealed record RoundBacklog(long Count, DateTimeOffset? OldestDeadline);
}
