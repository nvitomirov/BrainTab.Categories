using System.Diagnostics;
using System.Diagnostics.Metrics;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using Microsoft.AspNetCore.SignalR;

namespace BrainTab.Categories.Api.Realtime;

public sealed class GameHub(IRoomLifecycle lifecycle, LifecycleSettings settings) : Hub
{
    internal const string MeterName = "BrainTab.Categories.SignalR";
    private static readonly Meter Metrics = new(MeterName);
    private static readonly Counter<long> Opened = Metrics.CreateCounter<long>("signalr_connections_opened_total");
    private static readonly Counter<long> Closed = Metrics.CreateCounter<long>("signalr_connections_closed_total");
    private static readonly UpDownCounter<long> Active = Metrics.CreateUpDownCounter<long>("signalr_connections_active");
    private static readonly Histogram<double> Registration =
        Metrics.CreateHistogram<double>("signalr_registration_duration_seconds", "s");

    public override async Task OnConnectedAsync()
    {
        await base.OnConnectedAsync();
        Opened.Add(1);
        Active.Add(1);
    }

    public Task<object> Subscribe(string roomCode) => Register(roomCode, null, false);
    public Task<object> TakeOver(string roomCode, Guid tabId) => Register(roomCode, tabId, true);
    public Task<object> Resume(string roomCode, Guid tabId) => Register(roomCode, tabId, false);
    public Task<bool> Heartbeat() => lifecycle.HeartbeatAsync(Context.ConnectionId, Context.ConnectionAborted);

    private async Task<object> Register(string roomCode, Guid? tab, bool takeover)
    {
        var operation = takeover ? "TakeOver" : tab.HasValue ? "Resume" : "Subscribe";
        var start = Stopwatch.GetTimestamp();
        var outcome = "error";
        try
        {
            return await RegisterCore(roomCode, tab, takeover, result => outcome = result);
        }
        catch (HubException)
        {
            outcome = "denied";
            throw;
        }
        finally
        {
            Registration.Record(Stopwatch.GetElapsedTime(start).TotalSeconds,
                new KeyValuePair<string, object?>("operation", operation),
                new KeyValuePair<string, object?>("outcome", outcome));
        }
    }

    private async Task<object> RegisterCore(string roomCode, Guid? tab, bool takeover, Action<string> complete)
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
        catch (ApplicationRequestException error) when (tab.HasValue &&
            error.Failure is ApplicationRequestFailure.Forbidden or ApplicationRequestFailure.NotFound)
        {
            complete("unavailable");
            return new { subscribed = false, unavailable = true };
        }
        catch (ApplicationRequestException)
        {
            throw new HubException(denied);
        }
        if (change.Replaced)
        {
            complete("replaced");
            return new { subscribed = false, replaced = true };
        }
        var group = change.RoomId.ToString();
        if (change.PreviousConnection is { } old)
        {
            await Groups.RemoveFromGroupAsync(old, group);
            await Clients.Client(old).SendAsync("TabReplaced", new { roomId = change.RoomId });
        }
        Context.Items[code] = group;
        await Groups.AddToGroupAsync(Context.ConnectionId, group, Context.ConnectionAborted);
        complete("success");
        return new
        {
            roomCode = code, subscribed = true, mock = false,
            heartbeatSeconds = settings.ConnectionHeartbeatSeconds,
            recoveryGraceSeconds = settings.ReconnectGracePeriodSeconds
        };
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
        Closed.Add(1);
        Active.Add(-1);
        foreach (var code in Context.Items.Keys.OfType<string>().Where(k => k.Length == 6).ToArray())
            await lifecycle.DisconnectAsync(Context.ConnectionId, code, CancellationToken.None);
        await base.OnDisconnectedAsync(exception);
    }
}
