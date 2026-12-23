using BrainTab.Categories.Infrastructure.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

internal sealed class OutboxWorker(
    IServiceScopeFactory scopeFactory,
    TimeProvider clock,
    WorkerHealthTracker tracker,
    ILogger<OutboxWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var worker = logger.BeginScope(new Dictionary<string, object> { ["workerName"] = nameof(OutboxWorker) });
        var backoff = new PollingBackoff(clock);
        var health = tracker[WorkerName.OutboxWorker];
        health.Start();
        while (!stoppingToken.IsCancellationRequested)
        {
            var failed = false;
            void ReportFailure(Exception error)
            {
                failed = true;
                logger.LogError(error, "Outbox dispatch failed with {errorCode}", "outbox_publish_failed");
            }

            health.BeginPoll();
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var dispatcher = scope.ServiceProvider.GetRequiredService<OutboxDispatcher>();
                if (await dispatcher.DispatchNextAsync(stoppingToken, ReportFailure, health))
                {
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
                ReportFailure(exception);
            }

            var delay = failed ? backoff.Reset() : backoff.OnEmpty();
            await Task.Delay(delay, clock, stoppingToken);
        }
    }
}
