using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.AspNetCore.SignalR;

namespace BrainTab.Categories.Api.Realtime;

internal sealed class LifecycleOutboxHandler(IHubContext<GameHub> hub) : IOutboxMessageHandler
{
    public string EventType => "RoomLifecycle";
    private sealed record Message(string Type, Guid RoomId, Guid MemberId, int RoomVersion, string? ConnectionId);

    public async Task HandleAsync(Guid eventId, string payload, CancellationToken token)
    {
        var m = RoundPayload.Read<Message>(payload);
        if (m.Type is not ("PlayerLeft" or "PlayerReconnected" or "PlayerDisconnected" or "GameFinished" or "RoomClosed" or "HostChanged" or "RoundPreviewChanged"))
            throw new InvalidOutboxMessageException("Unexpected lifecycle notification.");
        var group = m.RoomId.ToString();
        if (m.ConnectionId != null)
            await hub.Groups.RemoveFromGroupAsync(m.ConnectionId, group, token);
        await hub.Clients.Group(group).SendAsync(m.Type, new { eventId, m.RoomId, m.MemberId, m.RoomVersion }, token);
    }
}
