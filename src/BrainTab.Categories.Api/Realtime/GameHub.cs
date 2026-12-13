using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;
using Microsoft.AspNetCore.SignalR;

namespace BrainTab.Categories.Api.Realtime;

public sealed class GameHub(IRoomStore rooms) : Hub
{
    public async Task<object> Subscribe(string roomCode)
    {
        const string denied = "Room subscription denied.";
        if (!Guid.TryParse(Context.UserIdentifier, out var participantId) ||
            roomCode is not { Length: 6 } || !roomCode.All(char.IsAsciiLetterOrDigit))
        {
            throw new HubException(denied);
        }

        var code = roomCode.ToUpperInvariant();
        RoomView room;
        try
        {
            room = await rooms.GetAsync(participantId, code, Context.ConnectionAborted);
        }
        catch (ApplicationRequestException)
        {
            throw new HubException(denied);
        }

        var group = room.Id.ToString();
        await Groups.AddToGroupAsync(Context.ConnectionId, group, Context.ConnectionAborted);
        Context.Items[code] = group;
        return new { roomCode = code, subscribed = true, mock = false };
    }

    public async Task Unsubscribe(string roomCode)
    {
        var code = roomCode?.ToUpperInvariant();
        if (code is not null && Context.Items.TryGetValue(code, out var value) && value is string group)
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, group, Context.ConnectionAborted);
            Context.Items.Remove(code);
        }
    }
}
