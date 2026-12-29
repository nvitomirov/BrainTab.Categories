using BrainTab.Categories.Infrastructure.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

internal sealed class OutboxWorker(
    IServiceScopeFactory scopeFactory,
    TimeProvider clock,
    WorkerHealthTracker tracker,
    ILogger<OutboxWorker> logger,
    IConfiguration? configuration = null) : BackgroundService
{
    private readonly int batchSize = ReadBatchSize(configuration?["Outbox:BatchSize"]);
    private static readonly TimeSpan RecentWorkWindow = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan RecentWorkDelay = TimeSpan.FromMilliseconds(100);

    private static int ReadBatchSize(string? configured)
    {
        if (configured is null) return 10;
        if (int.TryParse(configured, out var size) && size is >= 1 and <= 20) return size;
        throw new ArgumentOutOfRangeException("Outbox:BatchSize", "Expected a batch size between 1 and 20.");
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var worker = logger.BeginScope(new Dictionary<string, object> { ["workerName"] = nameof(OutboxWorker) });
        var backoff = new PollingBackoff(clock);
        var health = tracker[WorkerName.OutboxWorker];
        long? lastDispatch = null;
        health.Start();
        while (!stoppingToken.IsCancellationRequested)
        {
            var failed = false;

            health.BeginPoll();
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var dispatcher = scope.ServiceProvider.GetRequiredService<OutboxDispatcher>();
                if (await dispatcher.DispatchBatchAsync(stoppingToken, _ => failed = true, health, batchSize))
                {
                    lastDispatch = clock.GetTimestamp();
                    backoff.Reset();
                    continue;
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                health.FailPendingPoll();
                failed = true;
                logger.LogError(exception, "{eventName} {dispatchStage} {errorCode}",
                    "OutboxDispatchFailed", "poll", "outbox_poll_failed");
            }

            TimeSpan delay;
            if (failed)
            {
                lastDispatch = null;
                delay = backoff.Reset();
            }
            else
            {
                // An empty claim between bursts should not stall the next event for a full second.
                delay = lastDispatch is long timestamp && clock.GetElapsedTime(timestamp) < RecentWorkWindow
                    ? RecentWorkDelay
                    : backoff.OnEmpty();
            }
            await Task.Delay(delay, clock, stoppingToken);
        }
    }
}
