using BrainTab.Scattegories.Application.Rounds.Commands.ExpireRound;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Rounds;

internal sealed class RoundExpirationWorker(
    IServiceScopeFactory scopeFactory,
    TimeProvider clock,
    ILogger<RoundExpirationWorker> logger) : BackgroundService
{
    private const int BatchSize = 100;
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var timer = new PeriodicTimer(PollInterval, clock);
            do
            {
                try
                {
                    await ExpireDueRoundsAsync(stoppingToken);
                }
                catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
                {
                    logger.LogError(exception, "Could not scan for expired rounds. The scan will be retried.");
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal shutdown.
        }
    }

    private async Task ExpireDueRoundsAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ScattegoriesDbContext>();
        var handler = scope.ServiceProvider.GetRequiredService<ExpireRoundHandler>();
        var cutoff = clock.GetUtcNow();
        DueRound? after = null;

        while (true)
        {
            // Rounds created before the start snapshot migration have no review categories.
            var batch = await database.Database.SqlQuery<DueRound>($"""
                SELECT round.id AS "Id", round.ends_at AS "EndsAt"
                FROM rounds AS round
                WHERE round.review IS NULL
                  AND round.ends_at <= {cutoff}
                  AND ({after?.EndsAt}::timestamptz IS NULL
                       OR (round.ends_at, round.id) > ({after?.EndsAt}, {after?.Id}))
                  AND EXISTS (SELECT 1 FROM round_categories WHERE round_id = round.id)
                ORDER BY round.ends_at, round.id
                LIMIT {BatchSize}
                """).ToListAsync(cancellationToken);

            foreach (var round in batch)
            {
                try
                {
                    await handler.HandleAsync(round.Id, cancellationToken);
                }
                catch (Exception exception) when (!cancellationToken.IsCancellationRequested)
                {
                    logger.LogError(exception, "Could not expire round {RoundId}. The round will be retried.", round.Id);
                }
            }

            if (batch.Count < BatchSize)
            {
                return;
            }

            after = batch[^1];
        }
    }

    private sealed record DueRound(Guid Id, DateTimeOffset EndsAt);
}
