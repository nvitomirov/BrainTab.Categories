using System.Diagnostics.Metrics;

namespace BrainTab.Categories.Application.Diagnostics;

public static class GameTelemetry
{
    public const string MeterName = "BrainTab.Categories.Game";
    private static readonly Meter TelemetryMeter = new(MeterName);
    private static readonly Counter<long> RoomsCreated = TelemetryMeter.CreateCounter<long>("game_rooms_created_total");
    private static readonly Counter<long> GameStarts = TelemetryMeter.CreateCounter<long>("game_games_started_total");
    private static readonly Counter<long> Completions = TelemetryMeter.CreateCounter<long>("game_games_completed_total");
    private static readonly Counter<long> Abandonments = TelemetryMeter.CreateCounter<long>("game_games_abandoned_total");
    private static readonly Counter<long> ScoredRounds = TelemetryMeter.CreateCounter<long>("game_rounds_completed_total");
    private static readonly Histogram<double> CommandDuration =
        TelemetryMeter.CreateHistogram<double>("game_command_duration_seconds", "s");
    private static readonly Histogram<double> RoundTransitionDelay =
        TelemetryMeter.CreateHistogram<double>("game_round_transition_delay_seconds", "s");
    private static readonly Histogram<double> OutboxDispatchDuration =
        TelemetryMeter.CreateHistogram<double>("outbox_dispatch_duration_seconds", "s");

    private static long roundPending;
    private static double roundOldestAge;
    private static long outboxPending;
    private static double outboxOldestAge;
    private static long outboxBacklogAvailable;

    static GameTelemetry()
    {
        TelemetryMeter.CreateObservableGauge("round_expiration_pending",
            () => new Measurement<long>(Volatile.Read(ref roundPending)));
        TelemetryMeter.CreateObservableGauge("round_expiration_oldest_age_seconds",
            () => new Measurement<double>(Volatile.Read(ref roundOldestAge)), "s");
        TelemetryMeter.CreateObservableGauge("outbox_pending_messages",
            () => new Measurement<long>(Volatile.Read(ref outboxPending)));
        TelemetryMeter.CreateObservableGauge("outbox_oldest_message_age_seconds",
            () => new Measurement<double>(Volatile.Read(ref outboxOldestAge)), "s");
        TelemetryMeter.CreateObservableGauge("outbox_backlog_sample_available",
            () => new Measurement<long>(Volatile.Read(ref outboxBacklogAvailable)));
    }

    public static void RecordRoomCreated() => RoomsCreated.Add(1);

    public static void RecordGameCompleted() => Completions.Add(1);
    public static void RecordGameAbandoned() => Abandonments.Add(1);
    public static void RecordRoundCompleted() => ScoredRounds.Add(1);
    public static void RecordGameStarted() => GameStarts.Add(1);

    public static void RecordCommand(string command, string outcome, TimeSpan duration)
        => CommandDuration.Record(Seconds(duration),
            new KeyValuePair<string, object?>("command", command),
            new KeyValuePair<string, object?>("outcome", outcome));

    public static void RecordRoundTransition(TimeSpan delay)
        => RoundTransitionDelay.Record(Seconds(delay));

    public static void RecordOutboxDispatch(string outcome, TimeSpan duration)
        => OutboxDispatchDuration.Record(Seconds(duration),
            new KeyValuePair<string, object?>("outcome", outcome));

    public static void SetRoundBacklog(long pending, TimeSpan oldestAge)
    {
        Volatile.Write(ref roundPending, Math.Max(0, pending));
        Volatile.Write(ref roundOldestAge, Seconds(oldestAge));
    }

    public static void SetOutboxBacklog(long pending, TimeSpan oldestAge)
    {
        Volatile.Write(ref outboxPending, Math.Max(0, pending));
        Volatile.Write(ref outboxOldestAge, Seconds(oldestAge));
        Volatile.Write(ref outboxBacklogAvailable, 1);
    }

    public static void SetOutboxBacklogUnavailable()
        => Volatile.Write(ref outboxBacklogAvailable, 0);

    private static double Seconds(TimeSpan value) => Math.Max(0, value.TotalSeconds);
}
