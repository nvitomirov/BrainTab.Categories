using System.Diagnostics;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

internal sealed class OutboxMessage
{
    public Guid Id { get; init; }
    public required string EventType { get; init; }
    public required string Payload { get; init; }
    public string? TraceParent { get; private init; } = Activity.Current is { IdFormat: ActivityIdFormat.W3C } activity
        ? ValidateTraceParent(activity.Id)
        : null;
    public DateTimeOffset OccurredAt { get; init; }
    public DateTimeOffset? ProcessedAt { get; set; }
    public int AttemptCount { get; set; }
    public DateTimeOffset? NextAttemptAt { get; set; }
    public string? LastError { get; set; }
    public DateTimeOffset? InvalidAt { get; set; }

    internal static string? ValidateTraceParent(string? value)
        => value is { Length: 55 } && value.StartsWith("00-", StringComparison.Ordinal)
            // ActivityContext.TryParse skips the separators after the trace ID and span ID.
            && value[35] == '-' && value[52] == '-'
            && ActivityContext.TryParse(value, null, out _)
                ? value
                : null;
}
