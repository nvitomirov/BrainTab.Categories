using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence.Outbox;

public sealed class OutboxDispatcherMetricsTests
{
    [TestCase(false, "failure")]
    [TestCase(true, "success")]
    public void SuccessIsReportedOnlyAfterTheTransactionCommits(bool committed, string expected)
    {
        var message = new OutboxMessage
        {
            Id = Guid.NewGuid(),
            EventType = "test",
            Payload = "{}",
            OccurredAt = DateTimeOffset.UtcNow,
            ProcessedAt = DateTimeOffset.UtcNow
        };

        OutboxDispatcher.CommittedOutcome(message, committed).Should().Be(expected);
    }

    [Test]
    public void CommittedRetryAndInvalidMessagesKeepTheirBoundedOutcome()
    {
        var retry = Message();
        retry.NextAttemptAt = DateTimeOffset.UtcNow.AddSeconds(1);
        var invalid = Message();
        invalid.InvalidAt = DateTimeOffset.UtcNow;

        OutboxDispatcher.CommittedOutcome(retry, true).Should().Be("retry");
        OutboxDispatcher.CommittedOutcome(invalid, true).Should().Be("invalid");
    }

    private static OutboxMessage Message() => new()
    {
        Id = Guid.NewGuid(),
        EventType = "test",
        Payload = "{}",
        OccurredAt = DateTimeOffset.UtcNow
    };
}
