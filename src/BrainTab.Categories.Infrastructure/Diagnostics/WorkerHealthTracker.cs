using System.Diagnostics.Metrics;

namespace BrainTab.Categories.Infrastructure.Diagnostics;

public enum WorkerName { OutboxWorker, RoundExpirationWorker, RoomLifecycleWorker }
public enum PollStatus { Disabled = 0, Starting = 1, Idle = 2, Active = 3, Failed = 4 }

public readonly record struct WorkerSnapshot(PollStatus Status, DateTimeOffset? LastSuccess, bool Stalled);

public sealed class WorkerHealthTracker : IDisposable
{
    public const string MeterName = "BrainTab.Categories.Workers";
    private readonly Meter meter;
    private readonly Dictionary<WorkerName, WorkerHealth> workers;

    public WorkerHealthTracker(TimeProvider clock)
    {
        workers = Enum.GetValues<WorkerName>().ToDictionary(name => name, _ => new WorkerHealth(clock));
        meter = new Meter(new MeterOptions(MeterName) { Scope = this });
        meter.CreateObservableGauge("worker_enabled", () => Observe(s => s.Status == PollStatus.Disabled ? 0 : 1));
        meter.CreateObservableGauge("worker_poll_status", () => Observe(s => (int)s.Status));
        meter.CreateObservableGauge("worker_stalled", () => Observe(s => s.Stalled ? 1 : 0));
        meter.CreateObservableGauge("worker_last_success_timestamp_seconds",
            () => Observe(s => s.LastSuccess?.ToUnixTimeMilliseconds() / 1000d), "s");
    }

    public WorkerHealth this[WorkerName name] => workers[name];

    private IEnumerable<Measurement<double>> Observe(Func<WorkerSnapshot, double?> select)
    {
        foreach (var (name, health) in workers)
            if (select(health.Read()) is double value)
                yield return new Measurement<double>(value, new KeyValuePair<string, object?>("worker", name.ToString()));
    }

    public void Dispose() => meter.Dispose();
}

public sealed class WorkerHealth(TimeProvider clock)
{
    private static readonly TimeSpan StartupGrace = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(1);
    private readonly Lock gate = new();
    private PollStatus status;
    private long started;
    private long? lastPoll;
    private DateTimeOffset? lastSuccess;
    private bool pending;

    public void Start()
    {
        lock (gate)
        {
            started = clock.GetTimestamp();
            pending = false;
            lastPoll = null;
            lastSuccess = null;
            status = PollStatus.Starting;
        }
    }

    public void Succeeded(bool foundWork)
    {
        lock (gate)
        {
            pending = false;
            lastPoll = clock.GetTimestamp();
            lastSuccess = clock.GetUtcNow();
            status = foundWork ? PollStatus.Active : PollStatus.Idle;
        }
    }

    // Scope creation and transaction setup are part of the poll. Processing a returned row is separate.
    public void BeginPoll()
    {
        lock (gate) pending = true;
    }

    public void FailPendingPoll()
    {
        lock (gate)
        {
            if (!pending) return;
            pending = false;
            status = PollStatus.Failed;
        }
    }

    public WorkerSnapshot Read()
    {
        lock (gate)
        {
            // Evaluate on collection so a blocked loop cannot mask its own stall.
            var now = clock.GetTimestamp();
            var age = clock.GetElapsedTime(started, now);
            var stalled = status != PollStatus.Disabled && age > StartupGrace &&
                (lastPoll is long poll ? clock.GetElapsedTime(poll, now) > Timeout : age > StartupGrace + Timeout);
            return new WorkerSnapshot(status, lastSuccess, stalled);
        }
    }
}
