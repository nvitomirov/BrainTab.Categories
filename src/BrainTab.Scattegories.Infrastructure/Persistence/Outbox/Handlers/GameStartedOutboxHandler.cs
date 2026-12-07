using System.Text.Json;
using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Application.Games.Events;
using BrainTab.Scattegories.Domain.Rooms.Events;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Outbox.Handlers;

internal sealed class GameStartedOutboxHandler(IGameStartedPublisher publisher) : IOutboxMessageHandler
{
    public string EventType => nameof(GameStarted);

    public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
    {
        GameStartedPayload? started;
        try
        {
            started = JsonSerializer.Deserialize<GameStartedPayload>(payload, JsonSerializerOptions.Web);
        }
        catch (JsonException exception)
        {
            throw new InvalidOutboxMessageException("GameStarted payload has an invalid JSON format.", exception);
        }

        if (started is null || started.RoomId == Guid.Empty || started.RoundId == Guid.Empty)
        {
            throw new InvalidOutboxMessageException("GameStarted payload requires both RoomId and RoundId.");
        }

        var notification = new GameStartedNotification(eventId, started.RoomId, started.RoundId);

        return publisher.PublishAsync(notification, cancellationToken);
    }
}
