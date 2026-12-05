using Microsoft.AspNetCore.SignalR;

namespace BrainTab.Scattegories.Api;

public sealed class MockGameHub : Hub
{
    public async Task<object> Subscribe(string roomCode)
    {
        await Groups.AddToGroupAsync(Context.ConnectionId, roomCode.ToUpperInvariant());
        return new { roomCode = roomCode.ToUpperInvariant(), subscribed = true, mock = true };
    }

    public async Task Unsubscribe(string roomCode) =>
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, roomCode.ToUpperInvariant());
}
