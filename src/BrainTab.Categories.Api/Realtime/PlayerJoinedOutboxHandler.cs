using System.Text.Json;
using BrainTab.Categories.Domain.Rooms.Events;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.AspNetCore.SignalR;

namespace BrainTab.Categories.Api.Realtime;

internal sealed class PlayerJoinedOutboxHandler(IHubContext<GameHub> hub, ILogger<PlayerJoinedOutboxHandler> logger) : IOutboxMessageHandler
{
    public string EventType => nameof(PlayerJoined);

    public async Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
    {
        JoinedPayload? joined;
        try
        {
            joined = JsonSerializer.Deserialize<JoinedPayload>(payload, JsonSerializerOptions.Web);
        }
        catch (JsonException exception)
        {
            throw new InvalidOutboxMessageException("Invalid PlayerJoined JSON.", exception);
        }

        if (joined is null || joined.RoomId == Guid.Empty || joined.MemberId == Guid.Empty || joined.RoomVersion < 1)
        {
            throw new InvalidOutboxMessageException("PlayerJoined requires a room, a member and a positive version.");
        }

        using var scope = logger.BeginGameScope(joined.RoomId);
        await hub.Clients.Group(joined.RoomId.ToString()).SendAsync(EventType,
            new { eventId, joined.RoomId, joined.MemberId, joined.RoomVersion }, cancellationToken);
    }

    private sealed record JoinedPayload(Guid RoomId, Guid MemberId, int RoomVersion);
}
