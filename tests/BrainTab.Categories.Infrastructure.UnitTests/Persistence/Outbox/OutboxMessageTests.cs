using System.Diagnostics;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence.Outbox;

public class OutboxMessageTests
{
    private const string Valid = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

    [TestCase(null)]
    [TestCase("")]
    [TestCase(Valid + "-extra")]
    [TestCase("00-4bf92f3577b34da6a3ce929d0e0e4736:00f067aa0ba902b7-01")]
    [TestCase("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7:01")]
    [TestCase("01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")]
    [TestCase("00-00000000000000000000000000000000-00f067aa0ba902b7-01")]
    [TestCase("00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01")]
    [TestCase("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-zz")]
    public void InvalidTraceParentIsTreatedAsAbsent(string? value)
        => OutboxMessage.ValidateTraceParent(value).Should().BeNull();

    [Test]
    public void EnqueueWithoutAnActivityHasNoTraceParent()
    {
        var original = Activity.Current;
        try
        {
            Activity.Current = null;
            var message = new OutboxMessage { EventType = "TestEvent", Payload = "{}" };
            message.TraceParent.Should().BeNull();
        }
        finally
        {
            Activity.Current = original;
        }
    }

    [Test]
    public void EnqueueCapturesTheCurrentSpanInsteadOfTheIncomingParent()
    {
        using var command = new Activity("Command").SetParentId(Valid).SetIdFormat(ActivityIdFormat.W3C).Start();
        var message = new OutboxMessage { EventType = "TestEvent", Payload = "{}" };
        message.TraceParent.Should().Be(command.Id).And.NotBe(Valid);
    }
}
