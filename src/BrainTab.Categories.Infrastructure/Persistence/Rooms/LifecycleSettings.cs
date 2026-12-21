namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed class LifecycleSettings
{
    public int ReconnectGracePeriodSeconds { get; init; } = 300;
    public int ConnectionTimeoutSeconds { get; init; } = 45;
    public int ConnectionHeartbeatSeconds { get; init; } = 15;
    public int WorkerIntervalSeconds { get; init; } = 5;
}
