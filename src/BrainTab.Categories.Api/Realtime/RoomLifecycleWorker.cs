using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;

namespace BrainTab.Categories.Api.Realtime;

internal sealed class RoomLifecycleWorker(IServiceScopeFactory scopes, LifecycleSettings settings,
    ILogger<RoomLifecycleWorker> logger, TimeProvider clock, WorkerHealthTracker tracker) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken token)
    {
        using var worker = logger.BeginScope(new Dictionary<string, object> { ["workerName"] = nameof(RoomLifecycleWorker) });
        var health = tracker[WorkerName.RoomLifecycleWorker];
        health.Start();
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(settings.WorkerIntervalSeconds), clock);
        while (await timer.WaitForNextTickAsync(token))
        {
            health.BeginPoll();
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<IRoomLifecycle>().SweepAsync(token);
            }
            catch (Exception error) when (!token.IsCancellationRequested)
            {
                health.FailPendingPoll();
                logger.LogError(error, "Could not process room disconnections with {errorCode}", "room_lifecycle_sweep_failed");
            }
        }
    }
}
