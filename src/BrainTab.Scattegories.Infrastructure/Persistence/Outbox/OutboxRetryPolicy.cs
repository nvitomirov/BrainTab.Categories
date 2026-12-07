namespace BrainTab.Scattegories.Infrastructure.Persistence.Outbox;

internal static class OutboxRetryPolicy
{
    private const double InitialSeconds = 1;
    private const double MaximumSeconds = 60;
    private const double JitterFraction = 0.2;

    public static TimeSpan GetDelay(int attemptCount)
    {
        var delay = Math.Min(InitialSeconds * Math.Pow(2, attemptCount - 1), MaximumSeconds);
        var minimum = Math.Max(InitialSeconds, delay * (1 - JitterFraction));
        var maximum = Math.Min(MaximumSeconds, delay * (1 + JitterFraction));
        return TimeSpan.FromSeconds(minimum + (maximum - minimum) * Random.Shared.NextDouble());
    }
}
