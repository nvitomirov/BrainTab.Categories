using BrainTab.Scattegories.Infrastructure.Persistence.Outbox;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Scattegories.Infrastructure.UnitTests.Persistence.Outbox;

public class OutboxRetryPolicyTests
{
    [TestCase(1, 1, 1.2)]
    [TestCase(2, 1.6, 2.4)]
    [TestCase(3, 3.2, 4.8)]
    [TestCase(7, 48, 60)]
    [TestCase(100, 48, 60)]
    public void GetDelay_FollowsExponentialBackoffWithBoundedJitter(
        int attemptCount, double minimumSeconds, double maximumSeconds)
    {
        var delay = OutboxRetryPolicy.GetDelay(attemptCount);

        delay.Should().BeGreaterThanOrEqualTo(TimeSpan.FromSeconds(minimumSeconds))
            .And.BeLessThanOrEqualTo(TimeSpan.FromSeconds(maximumSeconds));
    }
}
