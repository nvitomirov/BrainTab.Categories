using System.Diagnostics;
using BrainTab.Categories.Application.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

// Telemetry-only, independent of message claiming and worker health. One bounded read per cadence,
// with a new scope per attempt; slow or failed reads never start overlapping samples.
internal sealed class OutboxBacklogWorker(
    IServiceScopeFactory scopeFactory,
    TimeProvider clock,
    ILogger<OutboxBacklogWorker> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan SampleTimeout = TimeSpan.FromSeconds(3);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                await SampleAsync(stoppingToken);
                await Task.Delay(Interval, clock, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    private async Task SampleAsync(CancellationToken stoppingToken)
    {
        var started = Stopwatch.GetTimestamp();
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        budget.CancelAfter(SampleTimeout);
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var database = scope.ServiceProvider.GetRequiredService<CategoriesDbContext>();
            var backlog = await database.OutboxMessages
                .Where(message => message.ProcessedAt == null && message.InvalidAt == null)
                .GroupBy(_ => 1)
                .Select(group => new { Count = group.LongCount(), Oldest = group.Min(message => message.OccurredAt) })
                .SingleOrDefaultAsync(budget.Token);
            var count = backlog?.Count ?? 0;
            var oldestAge = backlog is null ? TimeSpan.Zero : clock.GetUtcNow() - backlog.Oldest;
            GameTelemetry.SetOutboxBacklog(count, oldestAge);
            logger.LogInformation("{eventName} {pendingCount} {oldestAgeMs} {durationMs}", "OutboxBacklogSampled",
                count, Math.Max(0, oldestAge.TotalMilliseconds), Stopwatch.GetElapsedTime(started).TotalMilliseconds);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception)
        {
            // Keep the last known snapshot, but explicitly mark it stale; no dispatch health mutation.
            GameTelemetry.SetOutboxBacklogUnavailable();
            logger.LogWarning("{eventName} {errorCode}", "OutboxBacklogSampleFailed", "outbox_backlog_sample_failed");
        }
    }
}
