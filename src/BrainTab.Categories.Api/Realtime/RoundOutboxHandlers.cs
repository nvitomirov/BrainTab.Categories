using System.Text.Json;
using BrainTab.Categories.Domain.Rounds.Events;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.AspNetCore.SignalR;

namespace BrainTab.Categories.Api.Realtime;

internal sealed class AnswersSubmittedOutboxHandler(IHubContext<GameHub> hub) : IOutboxMessageHandler
{
    public string EventType => nameof(AnswersSubmitted);

    public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
    {
        var message = RoundPayload.Read<AnswersSubmitted>(payload);
        if (message.RoomId == Guid.Empty || message.RoundId == Guid.Empty ||
            message.MemberId == Guid.Empty || message.RoomVersion < 1)
        {
            throw new InvalidOutboxMessageException("Invalid AnswersSubmitted identifiers or version.");
        }

        return hub.Clients.Group(message.RoomId.ToString()).SendAsync(EventType,
            new { eventId, message.RoomId, message.RoundId, message.MemberId, message.RoomVersion }, cancellationToken);
    }
}

internal sealed class RoundReviewStartedOutboxHandler(IHubContext<GameHub> hub) : IOutboxMessageHandler
{
    public string EventType => nameof(RoundReviewStarted);

    public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
    {
        var message = RoundPayload.Read<RoundReviewStarted>(payload);
        // Previously queued review events have no version. Clients refresh unconditionally for them.
        if (message.RoomId == Guid.Empty || message.RoundId == Guid.Empty || message.RoomVersion is < 1 ||
            string.IsNullOrWhiteSpace(message.CategoryKey) || message.ReviewEndsAt <= message.ReviewStartedAt)
        {
            throw new InvalidOutboxMessageException("Invalid RoundReviewStarted payload.");
        }

        return hub.Clients.Group(message.RoomId.ToString()).SendAsync(EventType, new
        {
            eventId, message.RoomId, message.RoundId, columnId = message.CategoryKey,
            message.ReviewEndsAt, message.RoomVersion
        }, cancellationToken);
    }
}

internal sealed class RoundReviewCompletedOutboxHandler(IHubContext<GameHub> hub) : IOutboxMessageHandler
{
    public string EventType => nameof(RoundReviewCompleted);

    public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
    {
        var message = RoundPayload.Read<RoundReviewCompleted>(payload);
        if (message.RoomId == Guid.Empty || message.RoundId == Guid.Empty || message.RoomVersion < 1)
            throw new InvalidOutboxMessageException("Invalid RoundReviewCompleted identifiers or version.");

        return hub.Clients.Group(message.RoomId.ToString()).SendAsync(EventType,
            new { eventId, message.RoomId, message.RoundId, message.RoomVersion }, cancellationToken);
    }
}

internal sealed class ResultsReadyOutboxHandler(IHubContext<GameHub> hub) : IOutboxMessageHandler
{
    public string EventType => nameof(ResultsReady);

    public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
    {
        var message = RoundPayload.Read<ResultsReady>(payload);
        if (message.RoomId == Guid.Empty || message.RoundId == Guid.Empty || message.RoomVersion < 1)
            throw new InvalidOutboxMessageException("Invalid ResultsReady identifiers or version.");

        return hub.Clients.Group(message.RoomId.ToString()).SendAsync(EventType,
            new { eventId, message.RoomId, message.RoundId, message.RoomVersion }, cancellationToken);
    }
}

internal sealed class PlayerReadyOutboxHandler(IHubContext<GameHub> hub) : IOutboxMessageHandler
{
    public string EventType => nameof(PlayerReady);

    public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
    {
        var message = RoundPayload.Read<PlayerReady>(payload);
        if (message.RoomId == Guid.Empty || message.RoundId == Guid.Empty ||
            message.MemberId == Guid.Empty || message.RoomVersion < 1)
        {
            throw new InvalidOutboxMessageException("Invalid PlayerReady identifiers or version.");
        }

        return hub.Clients.Group(message.RoomId.ToString()).SendAsync(EventType,
            new { eventId, message.RoomId, message.RoundId, message.MemberId, message.RoomVersion }, cancellationToken);
    }
}

internal sealed class RoundStartedOutboxHandler(IHubContext<GameHub> hub) : IOutboxMessageHandler
{
    public string EventType => nameof(RoundStarted);

    public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
    {
        var message = RoundPayload.Read<RoundStarted>(payload);
        if (message.RoomId == Guid.Empty || message.RoundId == Guid.Empty || message.RoomVersion < 1)
            throw new InvalidOutboxMessageException("Invalid RoundStarted identifiers or version.");

        return hub.Clients.Group(message.RoomId.ToString()).SendAsync(EventType,
            new { eventId, message.RoomId, message.RoundId, message.RoomVersion }, cancellationToken);
    }
}

internal static class RoundPayload
{
    internal static T Read<T>(string payload) where T : class
    {
        try
        {
            return JsonSerializer.Deserialize<T>(payload, JsonSerializerOptions.Web)
                ?? throw new InvalidOutboxMessageException($"Missing {typeof(T).Name} payload.");
        }
        catch (JsonException exception)
        {
            throw new InvalidOutboxMessageException($"Invalid {typeof(T).Name} JSON.", exception);
        }
    }
}
