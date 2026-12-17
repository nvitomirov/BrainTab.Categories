using BrainTab.Categories.Infrastructure.Persistence;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence;

public class PollingBackoffTests
{
    [Test]
    public void EmptyPollsDoubleAfterOneMinuteAndStopAtFiveSeconds()
    {
        var clock = new ManualClock();
        var backoff = new PollingBackoff(clock);
        clock.Advance(59);
        Assert.That(backoff.OnEmpty(), Is.EqualTo(TimeSpan.FromSeconds(1)));
        clock.Advance(1);
        foreach (var seconds in new[] { 2, 4, 5, 5 })
        {
            Assert.That(backoff.OnEmpty(), Is.EqualTo(TimeSpan.FromSeconds(seconds)));
            clock.Advance(seconds);
        }
    }

    [Test]
    public void ResetRestartsOnlyTheAffectedWorkersIdleWindow()
    {
        var clock = new ManualClock();
        var rounds = new PollingBackoff(clock);
        var outbox = new PollingBackoff(clock);
        clock.Advance(60);
        rounds.OnEmpty();
        outbox.OnEmpty();
        clock.Advance(2);
        Assert.That(outbox.Reset(), Is.EqualTo(TimeSpan.FromSeconds(1)));
        Assert.That(rounds.OnEmpty(), Is.EqualTo(TimeSpan.FromSeconds(4)));
        clock.Advance(59);
        Assert.That(outbox.OnEmpty(), Is.EqualTo(TimeSpan.FromSeconds(1)));
        clock.Advance(1);
        Assert.That(outbox.OnEmpty(), Is.EqualTo(TimeSpan.FromSeconds(2)));
    }

    private sealed class ManualClock : TimeProvider
    {
        private long timestamp;
        public override long GetTimestamp() => timestamp;
        public void Advance(int seconds) => timestamp += seconds * TimestampFrequency;
    }
}
