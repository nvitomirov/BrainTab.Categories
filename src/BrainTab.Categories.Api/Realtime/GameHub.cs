using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using Microsoft.AspNetCore.SignalR;

namespace BrainTab.Categories.Api.Realtime;

public sealed class GameHub(IRoomLifecycle lifecycle, LifecycleSettings settings) : Hub
{
    public Task<object> Subscribe(string roomCode) => Register(roomCode, null, false);
    public Task<object> TakeOver(string roomCode, Guid tabId) => Register(roomCode, tabId, true);
    public Task<object> Resume(string roomCode, Guid tabId) => Register(roomCode, tabId, false);
    public Task<bool> Heartbeat() => lifecycle.HeartbeatAsync(Context.ConnectionId, Context.ConnectionAborted);

    private async Task<object> Register(string roomCode, Guid? tab, bool takeover)
    {
        const string denied = "Room subscription denied.";
        if (!Guid.TryParse(Context.UserIdentifier, out var participant) || tab == Guid.Empty ||
            roomCode is not { Length: 6 } || !roomCode.All(char.IsAsciiLetterOrDigit))
            throw new HubException(denied);

        var code = roomCode.ToUpperInvariant();
        ConnectionChange change;
        try
        {
            change = await lifecycle.ConnectAsync(participant, code, Context.ConnectionId, tab, takeover, Context.ConnectionAborted);
        }
        catch (ApplicationRequestException error) when (!takeover && tab.HasValue &&
            error.Failure is ApplicationRequestFailure.Forbidden or ApplicationRequestFailure.NotFound)
        {
            return new { subscribed = false, unavailable = true };
        }
        catch (ApplicationRequestException)
        {
            throw new HubException(denied);
        }
        if (change.Replaced) return new { subscribed = false, replaced = true };
        var group = change.RoomId.ToString();
        if (change.PreviousConnection is { } old)
        {
            await Groups.RemoveFromGroupAsync(old, group);
            await Clients.Client(old).SendAsync("TabReplaced", new { roomId = change.RoomId });
        }
        Context.Items[code] = group;
        await Groups.AddToGroupAsync(Context.ConnectionId, group, Context.ConnectionAborted);
        return new { roomCode = code, subscribed = true, mock = false, heartbeatSeconds = settings.ConnectionHeartbeatSeconds };
    }

    public async Task Unsubscribe(string roomCode)
    {
        var code = roomCode?.ToUpperInvariant();
        if (code is not null && Context.Items.TryGetValue(code, out var value) && value is string group)
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, group);
            await lifecycle.DisconnectAsync(Context.ConnectionId, code, CancellationToken.None);
            Context.Items.Remove(code);
        }
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        foreach (var code in Context.Items.Keys.OfType<string>().Where(k => k.Length == 6).ToArray())
            await lifecycle.DisconnectAsync(Context.ConnectionId, code, CancellationToken.None);
        await base.OnDisconnectedAsync(exception);
    }
}
