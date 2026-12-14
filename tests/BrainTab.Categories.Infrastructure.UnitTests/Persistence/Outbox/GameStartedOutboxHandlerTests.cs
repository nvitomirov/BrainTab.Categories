using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Games.Events;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using BrainTab.Categories.Infrastructure.Persistence.Outbox.Handlers;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence.Outbox;

public class GameStartedOutboxHandlerTests
{
    [TestCase("null")]
    [TestCase("{}")]
    [TestCase("{\"roomId\":\"not-a-guid\"}")]
    public async Task HandleAsync_RejectsAnInvalidPayload(string payload)
    {
        var handler = new GameStartedOutboxHandler(new UnexpectedPublisher());
        Func<Task> handle = () => handler.HandleAsync(Guid.NewGuid(), payload, CancellationToken.None);

        await handle.Should().ThrowAsync<InvalidOutboxMessageException>();
    }

    [Test]
    public async Task HandleAsync_PublishesExistingEventsWithoutARoomVersion()
    {
        var eventId = Guid.NewGuid();
        var roomId = Guid.NewGuid();
        var roundId = Guid.NewGuid();
        var publisher = new RecordingPublisher();
        var handler = new GameStartedOutboxHandler(publisher);
        var payload = System.Text.Json.JsonSerializer.Serialize(new { roomId, roundId });
        await handler.HandleAsync(eventId, payload, CancellationToken.None);
        publisher.Received.Should().Be(new GameStartedNotification(eventId, roomId, roundId, null));
    }

    private sealed class RecordingPublisher : IGameStartedPublisher
    {
        public GameStartedNotification? Received { get; private set; }

        public Task PublishAsync(GameStartedNotification notification, CancellationToken cancellationToken = default)
        {
            Received = notification;
            return Task.CompletedTask;
        }
    }

    private sealed class UnexpectedPublisher : IGameStartedPublisher
    {
        public Task PublishAsync(GameStartedNotification notification, CancellationToken cancellationToken = default)
            => throw new AssertionException("An invalid message reached the publisher.");
    }
}
