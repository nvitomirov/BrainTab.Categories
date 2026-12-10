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

    private sealed class UnexpectedPublisher : IGameStartedPublisher
    {
        public Task PublishAsync(GameStartedNotification notification, CancellationToken cancellationToken = default)
            => throw new AssertionException("An invalid message reached the publisher.");
    }
}
