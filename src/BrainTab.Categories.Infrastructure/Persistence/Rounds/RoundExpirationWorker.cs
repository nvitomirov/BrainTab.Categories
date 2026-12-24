using BrainTab.Categories.Application.Diagnostics;
using BrainTab.Categories.Infrastructure.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

internal sealed class RoundExpirationWorker(
    IServiceScopeFactory scopeFactory,
    TimeProvider clock,
    WorkerHealthTracker tracker,
    ILogger<RoundExpirationWorker> logger) : BackgroundService
{
    private readonly WorkerHealth health = tracker[WorkerName.RoundExpirationWorker];

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        health.Start();
        using var worker = logger.BeginScope(new Dictionary<string, object> { ["workerName"] = nameof(RoundExpirationWorker) });
        try
        {
            var backoff = new PollingBackoff(clock);
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1), clock);
            do
            {
                TimeSpan interval;
                health.BeginPoll();
                try
                {
                    var foundWork = await ExpireDueRoundsAsync(stoppingToken);
                    interval = foundWork ? backoff.Reset() : backoff.OnEmpty();
                }
                catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
                {
                    health.FailPendingPoll();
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
                       MIN(CASE
                           WHEN round.review_completed_at IS NOT NULL AND round.scored_at IS NULL
                               THEN round.review_completed_at
                           ELSE COALESCE(round.review_ends_at, round.ends_at)
                       END) AS "OldestDeadline"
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
            health.BeginPoll();
            await using var database = new CategoriesDbContext(options);
            await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);

            // Rounds created before the start snapshot migration have no review categories.
            var claimed = await database.Database.SqlQuery<DueRound>($"""
                SELECT round.id AS "Id", CASE
                    WHEN round.review_completed_at IS NOT NULL AND round.scored_at IS NULL
                        THEN round.review_completed_at
                    ELSE COALESCE(round.review_ends_at, round.ends_at)
                END AS "EndsAt"
                FROM rounds AS round JOIN rooms AS room ON room.id = round.room_id
                WHERE ((round.review IS NULL AND round.ends_at <= {cutoff})
                    OR round.review_ends_at <= {cutoff}
                    OR (round.review_completed_at IS NOT NULL AND round.scored_at IS NULL))
                  AND ({after?.EndsAt}::timestamptz IS NULL
                       OR (CASE
                    WHEN round.review_completed_at IS NOT NULL AND round.scored_at IS NULL
                        THEN round.review_completed_at
                    ELSE COALESCE(round.review_ends_at, round.ends_at)
                END, round.id) > ({after?.EndsAt}, {after?.Id}))
                  AND room.status = 'InGame'
                  AND EXISTS (SELECT 1 FROM round_categories WHERE round_id = round.id)
                ORDER BY CASE
                    WHEN round.review_completed_at IS NOT NULL AND round.scored_at IS NULL
                        THEN round.review_completed_at
                    ELSE COALESCE(round.review_ends_at, round.ends_at)
                END, round.id
                LIMIT 1
                FOR UPDATE OF room, round SKIP LOCKED
                """).ToListAsync(cancellationToken);
            var candidate = claimed.SingleOrDefault();
            health.Succeeded(candidate is not null);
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
                var delay = TransitionDelay(clock, candidate.EndsAt, null, null);
                GameTelemetry.RecordRoundTransition(delay);
                logger.LogInformation("{eventName} {transitionDelayMs}", "RoundTransitionCommitted",
                    Math.Max(0, delay.TotalMilliseconds));
            }
            catch (Exception exception) when (!cancellationToken.IsCancellationRequested)
            {
                logger.LogError(exception, "Could not expire round {RoundId} with {errorCode}", candidate.Id, "round_transition_failed");
            }
        }
    }

    internal static DateTimeOffset EffectiveDeadline(
        DateTimeOffset endsAt,
        DateTimeOffset? reviewEndsAt,
        DateTimeOffset? reviewCompletedAt)
        => reviewCompletedAt ?? reviewEndsAt ?? endsAt;

    internal static TimeSpan TransitionDelay(
        TimeProvider clock,
        DateTimeOffset endsAt,
        DateTimeOffset? reviewEndsAt,
        DateTimeOffset? reviewCompletedAt)
        => clock.GetUtcNow() - EffectiveDeadline(endsAt, reviewEndsAt, reviewCompletedAt);

    private sealed record DueRound(Guid Id, DateTimeOffset EndsAt);
    private sealed record RoundBacklog(long Count, DateTimeOffset? OldestDeadline);
}
