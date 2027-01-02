using System.Net;
using System.Text.Json;
using System.Threading.Channels;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [Test]
    public async Task SignalR_RequiresAValidSessionAtNegotiation()
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var client = CreateClient(app);
        var (_, token) = await CreateProfileAsync(client, "Ana");
        using var expired = CreateClient(app, token);
        clock.Now = StartedAt.AddDays(8);
        const string path = "/hubs/game/negotiate?negotiateVersion=1";
        using var missingResponse = await client.PostAsync(path, null);
        using var expiredResponse = await expired.PostAsync(path, null);
        missingResponse.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        expiredResponse.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [TestCase(false), TestCase(true), NonParallelizable]
    public async Task SignalR_MeasuresConnectionAndSubscriptionOutcomesWithoutIds(bool pronounceable)
    {
        using var app = CreateApp(new TestClock(DateTimeOffset.UtcNow));
        using var client = CreateClient(app);
        var (_, token) = await CreateProfileAsync(client, "Host");
        using var host = CreateClient(app, token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), pronounceableCode = pronounceable });
        var code = room.GetProperty("roomCode").GetString()!;
        var counts = new System.Collections.Concurrent.ConcurrentQueue<(string Name, long Value)>();
        var calls = new System.Collections.Concurrent.ConcurrentQueue<string>();
        using var listener = new System.Diagnostics.Metrics.MeterListener();
        listener.InstrumentPublished = (instrument, current) =>
        {
            if (instrument.Meter.Name == "BrainTab.Categories.SignalR") current.EnableMeasurementEvents(instrument);
        };
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
            counts.Enqueue((tags.IsEmpty ? instrument.Name : "unexpected dimensions", value)));
        listener.SetMeasurementEventCallback<double>((instrument, value, tags, _) =>
        {
            if (value >= 0 && instrument.Name == "signalr_registration_duration_seconds")
                calls.Enqueue(string.Join(",", tags.ToArray().Select(t => t.Key + "=" + t.Value)));
        });
        listener.Start();
        await using var connection = GameConnection(app, token);
        await connection.StartAsync();
        var tab = Guid.NewGuid();
        await connection.InvokeAsync("Subscribe", " " + code.ToLowerInvariant() + " ");
        var registration = await connection.InvokeAsync<JsonElement>("TakeOver", code, tab);
        registration.TryGetProperty("recoveryGraceSeconds", out var grace).Should().BeTrue(
            "the client needs the configured recovery window");
        grace.GetInt32().Should().Be(new BrainTab.Categories.Infrastructure.Persistence.Rooms.LifecycleSettings().ReconnectGracePeriodSeconds);
        await connection.InvokeAsync("Resume", code, tab);
        Func<Task> denied = () => connection.InvokeAsync("Subscribe", "!");
        await denied.Should().ThrowAsync<HubException>();
        await using var other = GameConnection(app, token);
        await other.StartAsync();
        var nextTab = Guid.NewGuid();
        await other.InvokeAsync("TakeOver", code, nextTab);
        var stale = await connection.InvokeAsync<JsonElement>("Resume", code, tab);
        stale.GetProperty("replaced").GetBoolean().Should().BeTrue();
        stale.GetProperty("subscribed").GetBoolean().Should().BeFalse();
        await connection.StopAsync();
        var current = await other.InvokeAsync<JsonElement>("Resume", code, nextTab);
        current.GetProperty("subscribed").GetBoolean().Should().BeTrue();
        await other.StopAsync();
        Assert.That(calls.ToArray(), Is.EquivalentTo(new[] {
            "operation=Subscribe,outcome=success", "operation=TakeOver,outcome=success",
            "operation=Resume,outcome=success", "operation=Subscribe,outcome=denied",
            "operation=TakeOver,outcome=success", "operation=Resume,outcome=replaced",
            "operation=Resume,outcome=success"
        }));
        Assert.That(() => counts.Count, Is.EqualTo(8).After(3000, 50));
        Assert.That(counts.ToArray(), Is.EquivalentTo(new[] {
            ("signalr_connections_opened_total", 1L), ("signalr_connections_closed_total", 1L),
            ("signalr_connections_active", 1L), ("signalr_connections_active", -1L),
            ("signalr_connections_opened_total", 1L), ("signalr_connections_closed_total", 1L),
            ("signalr_connections_active", 1L), ("signalr_connections_active", -1L)
        }));
    }

    [Test]
    public async Task SignalR_RejectsNonMembersWithoutDisclosingRoomExistence()
    {
        using var app = CreateApp(new TestClock(DateTimeOffset.UtcNow));
        using var client = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(client, "Host")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var (_, token) = await CreateProfileAsync(client, "Outsider");
        await using var connection = GameConnection(app, token);
        await connection.StartAsync();

        foreach (var code in new[] { room.GetProperty("roomCode").GetString(), "ABC123", "!" })
        {
            Func<Task> subscribe = () => connection.InvokeAsync("Subscribe", code);
            await subscribe.Should().ThrowAsync<HubException>().WithMessage("*Room subscription denied*");
        }
    }

    [TestCase(false), TestCase(true)]
    public async Task SignalR_DeliversCommittedJoinsOnlyToSubscribedMembersAcrossReconnects(bool pronounceable)
    {
        using var app = CreateApp(new TestClock(DateTimeOffset.UtcNow));
        using var client = CreateClient(app);
        var (_, token) = await CreateProfileAsync(client, "Host");
        using var host = CreateClient(app, token);
        var (_, guestToken) = await CreateProfileAsync(client, "Guest");
        using var guest = CreateClient(app, guestToken);
        using var third = CreateClient(app, (await CreateProfileAsync(client, "Third")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), pronounceableCode = pronounceable });
        var code = room.GetProperty("roomCode").GetString()!;
        var otherToken = (await CreateProfileAsync(client, "Other")).Token;
        using var otherHost = CreateClient(app, otherToken);
        using var otherGuest = CreateClient(app, (await CreateProfileAsync(client, "Fourth")).Token);
        await using var isolated = GameConnection(app, otherToken);
        var isolatedEvents = Listen(isolated);
        await isolated.StartAsync();
        var other = await CreateRoomAsync(otherHost, new { commandId = Guid.NewGuid() });
        var otherCode = other.GetProperty("roomCode").GetString()!;
        await using var first = GameConnection(app, token);
        await using var second = GameConnection(app, guestToken);
        var firstEvents = Listen(first);
        var secondEvents = Listen(second);
        await first.StartAsync();
        await second.StartAsync();
        var ack = await first.InvokeAsync<JsonElement>("Subscribe", code.ToLowerInvariant());
        ack.GetProperty("roomCode").GetString().Should().Be(code);
        ack.GetProperty("subscribed").GetBoolean().Should().BeTrue();
        await isolated.InvokeAsync("Subscribe", otherCode);

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var snapshot = await JoinRoomAsync(guest, code, JoinId);
        var notice = await firstEvents.ReadAsync(timeout.Token);
        notice.GetProperty("eventId").GetGuid().Should().NotBeEmpty();
        notice.GetProperty("roomId").GetGuid().Should().Be(room.GetProperty("roomId").GetGuid());
        notice.GetProperty("memberId").GetGuid().Should().Be(snapshot.GetProperty("currentPlayerId").GetGuid());
        notice.GetProperty("roomVersion").GetInt32().Should().Be(2);
        notice.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("eventId", "roomId", "memberId", "roomVersion");

        await first.StopAsync();
        await first.StartAsync();
        await first.InvokeAsync("Subscribe", code);
        await second.InvokeAsync("Subscribe", code);
        await JoinRoomAsync(third, code, JoinId);
        var update = await firstEvents.ReadAsync(timeout.Token);
        update.GetProperty("roomVersion").GetInt32().Should().Be(5);
        (await secondEvents.ReadAsync(timeout.Token)).GetRawText().Should().Be(update.GetRawText());

        await second.InvokeAsync("Unsubscribe", code.ToLowerInvariant());
        await JoinRoomAsync(host, code, Guid.NewGuid());
        using var last = CreateClient(app, (await CreateProfileAsync(client, "Last")).Token);
        await JoinRoomAsync(last, code, JoinId);
        (await firstEvents.ReadAsync(timeout.Token)).GetProperty("roomVersion").GetInt32().Should().Be(7);
        await JoinRoomAsync(otherGuest, otherCode, Guid.NewGuid());
        (await isolatedEvents.ReadAsync(timeout.Token)).GetProperty("roomId").GetGuid()
            .Should().Be(other.GetProperty("roomId").GetGuid());
    }

    [Test]
    public async Task SignalR_ClosesAnOpenWebSocketWhenTheSessionExpires()
    {
        using var app = CreateApp(new TestClock(DateTimeOffset.UtcNow));
        using var client = CreateClient(app);
        var (participant, token) = await CreateProfileAsync(client, "Host");
        var socket = app.Server.CreateWebSocketClient();
        socket.ConfigureRequest = request => request.Headers["Cookie"] = $"{CookieName}={token}";
        await using var connection = new HubConnectionBuilder().WithUrl("https://localhost/hubs/game", options =>
        {
            options.Transports = HttpTransportType.WebSockets;
            options.SkipNegotiation = true;
            options.WebSocketFactory = async (context, cancellationToken) =>
                await socket.ConnectAsync(context.Uri, cancellationToken);
        }).Build();
        var closed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        connection.Closed += _ =>
        {
            closed.TrySetResult();
            return Task.CompletedTask;
        };

        await using var db = new CategoriesDbContext(_options);
        // AuthenticationProperties persists ticket expiration at whole-second precision.
        var expiration = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 4);
        await db.Database.ExecuteSqlAsync($"""
            UPDATE participant_sessions SET expires_at = {expiration} WHERE participant_id = {participant}
            """);
        await connection.StartAsync();
        await closed.Task.WaitAsync(TimeSpan.FromSeconds(12));
        DateTimeOffset.UtcNow.Should().BeOnOrAfter(expiration);
    }

    private static ChannelReader<JsonElement> Listen(HubConnection connection)
    {
        var events = Channel.CreateUnbounded<JsonElement>();
        connection.On<JsonElement>("PlayerJoined", message => events.Writer.TryWrite(message));
        return events.Reader;
    }

    private static HubConnection GameConnection(WebApplicationFactory<Program> app, string token)
        => new HubConnectionBuilder().WithUrl("https://localhost/hubs/game", options =>
        {
            options.Transports = HttpTransportType.LongPolling;
            options.HttpMessageHandlerFactory = _ => app.Server.CreateHandler();
            options.Headers["Cookie"] = $"{CookieName}={token}";
        }).Build();
}
