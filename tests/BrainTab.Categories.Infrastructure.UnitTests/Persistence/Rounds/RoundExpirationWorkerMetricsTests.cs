using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence.Rounds;

public sealed class RoundExpirationWorkerMetricsTests
{
    [Test]
    public void EarlyCompletedReviewUsesCompletionAsTheEffectiveDeadline()
    {
        var endsAt = new DateTimeOffset(2026, 12, 23, 0, 10, 0, TimeSpan.Zero);
        var reviewEndsAt = endsAt.AddMinutes(1);
        var completedAt = endsAt.AddMinutes(-2);
        var clock = new FixedClock(completedAt.AddSeconds(3));

        RoundExpirationWorker.EffectiveDeadline(endsAt, reviewEndsAt, completedAt)
            .Should().Be(completedAt);
        RoundExpirationWorker.TransitionDelay(clock, endsAt, reviewEndsAt, completedAt)
            .Should().Be(TimeSpan.FromSeconds(3));
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
