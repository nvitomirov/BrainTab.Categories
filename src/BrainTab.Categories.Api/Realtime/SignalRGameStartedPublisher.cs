using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Games.Events;
using BrainTab.Categories.Domain.Rooms.Events;
using Microsoft.AspNetCore.SignalR;

namespace BrainTab.Categories.Api.Realtime;

internal sealed class SignalRGameStartedPublisher(IHubContext<GameHub> hub) : IGameStartedPublisher
{
    public Task PublishAsync(GameStartedNotification notification, CancellationToken cancellationToken = default)
        => hub.Clients.Group(notification.RoomId.ToString())
            .SendAsync(nameof(GameStarted), notification, cancellationToken);
}
