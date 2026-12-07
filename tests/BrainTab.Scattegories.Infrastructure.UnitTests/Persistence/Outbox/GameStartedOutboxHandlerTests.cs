using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Application.Games.Events;
using BrainTab.Scattegories.Infrastructure.Persistence.Outbox;
using BrainTab.Scattegories.Infrastructure.Persistence.Outbox.Handlers;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Scattegories.Infrastructure.UnitTests.Persistence.Outbox;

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

    private sealed class UnexpectedPublisher : IGameStartedPublisher
    {
        public Task PublishAsync(GameStartedNotification notification, CancellationToken cancellationToken = default)
            => throw new AssertionException("An invalid message reached the publisher.");
    }
}
