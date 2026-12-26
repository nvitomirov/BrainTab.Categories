using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR.Client;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    private static System.Diagnostics.Metrics.MeterListener ObserveTransitions(
        System.Collections.Concurrent.ConcurrentQueue<string> events)
    {
        var listener = new System.Diagnostics.Metrics.MeterListener();
        listener.InstrumentPublished = (instrument, current) =>
        {
            if (instrument.Meter.Name == "BrainTab.Categories.Game" &&
                instrument.Name is "game_games_completed_total" or "game_games_abandoned_total" or "game_rounds_completed_total")
                current.EnableMeasurementEvents(instrument);
        };
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
            events.Enqueue(tags.Length == 0 && value == 1 ? instrument.Name : "unexpected measurement"));
        listener.Start();
        return listener;
    }

    [Test, NonParallelizable]
    public async Task LastDepartureAbandonsOnlyAnUnfinishedGameOnce()
    {
        var events = new System.Collections.Concurrent.ConcurrentQueue<string>();
        using var listener = ObserveTransitions(events);
        using var app = CreateApp(new TestClock(DateTimeOffset.UtcNow));
        using var anon = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anon, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anon, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        using var leave = await guest.PostAsJsonAsync(game.Room + "/leave", new { commandId = Guid.NewGuid() });
        leave.EnsureSuccessStatusCode();
        events.Should().BeEmpty();
        var command = new { commandId = Guid.NewGuid() };
        using var last = await host.PostAsJsonAsync(game.Room + "/leave", command);
        last.EnsureSuccessStatusCode();
        using var retry = await host.PostAsJsonAsync(game.Room + "/leave", command);
        retry.EnsureSuccessStatusCode();
        events.Should().Equal("game_games_abandoned_total");
    }

    [Test, NonParallelizable]
    public async Task Lifecycle_ExitTransfersHostAndEndsAccess()
    {
        var events = new System.Collections.Concurrent.ConcurrentQueue<string>();
        using var listener = ObserveTransitions(events);
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anon = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anon, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anon, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        using var denied = await guest.PostAsJsonAsync(game.Room + "/finish", new { commandId = Guid.NewGuid() });
        ((int)denied.StatusCode).Should().Be(403);
        var leave = new { commandId = Guid.NewGuid() };
        using var first = await host.PostAsJsonAsync(game.Room + "/leave", leave);
        first.EnsureSuccessStatusCode();
        using var retry = await host.PostAsJsonAsync(game.Room + "/leave", leave);
        (await retry.Content.ReadAsStringAsync()).Should().Be(await first.Content.ReadAsStringAsync());
        var view = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        view.GetProperty("hostPlayerId").GetGuid().Should().Be(game.GuestId);
        view.GetProperty("phase").GetString().Should().Be("answering");
        using var gone = await host.GetAsync(game.Room);
        ((int)gone.StatusCode).Should().Be(403);
        using var stop = await guest.PostAsJsonAsync(game.Room + "/finish", new { commandId = Guid.NewGuid() });
        stop.EnsureSuccessStatusCode();
        (await guest.GetFromJsonAsync<JsonElement>(game.Room)).GetProperty("phase").GetString().Should().Be("finished");
        using var last = await guest.PostAsJsonAsync(game.Room + "/leave", new { commandId = Guid.NewGuid() });
        last.EnsureSuccessStatusCode();
        using var closed = await guest.GetAsync(game.Room);
        closed.IsSuccessStatusCode.Should().BeFalse();
        events.Should().Equal("game_games_completed_total");
    }

    [Test]
    public async Task Lifecycle_SilentLossClosesAnEmptyLobbyAfterTheLeaseAndReturnWindow()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anon = CreateClient(app);
        var token = (await CreateProfileAsync(anon, "Host")).Token;
        using var host = CreateClient(app, token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        var id = room.GetProperty("roomId").GetGuid();
        await using var hub = GameConnection(app, token);
        await hub.StartAsync();
        var tab = Guid.NewGuid();
        await hub.InvokeAsync("TakeOver", code, tab);

        // No heartbeat and no explicit disconnect. The original lease expires after 45 seconds.
        clock.Now = clock.Now.AddSeconds(45 + 301);
        var denied = await hub.InvokeAsync<JsonElement>("Resume", code, tab);
        denied.GetProperty("unavailable").GetBoolean().Should().BeTrue();
        await using var db = new CategoriesDbContext(_options);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while (!await db.Set<Room>().AnyAsync(r => r.Id == id && r.Status == RoomStatus.Closed, timeout.Token))
            await Task.Delay(200, timeout.Token);
        using var gone = await host.GetAsync($"/api/rooms/{code}");
        ((int)gone.StatusCode).Should().Be(403);
    }

    [Test]
    public async Task Lifecycle_OnlyCurrentTabCanWriteAndTimeoutTransfersHost()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anon = CreateClient(app);
        var token = (await CreateProfileAsync(anon, "Host")).Token;
        using var host = CreateClient(app, token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anon, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        await using var first = GameConnection(app, token);
        await using var second = GameConnection(app, token);
        await first.StartAsync();
        await second.StartAsync();
        var old = Guid.NewGuid();
        var active = Guid.NewGuid();
        await first.InvokeAsync("TakeOver", game.Code, old);
        await second.InvokeAsync("TakeOver", game.Code, active);
        host.DefaultRequestHeaders.Add("X-Game-Tab", old.ToString());
        using var stale = await host.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Niš" });
        ((int)stale.StatusCode).Should().Be(409);
        await first.StopAsync();
        host.DefaultRequestHeaders.Remove("X-Game-Tab");
        host.DefaultRequestHeaders.Add("X-Game-Tab", active.ToString());
        using var ok = await host.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Niš" });
        ok.EnsureSuccessStatusCode();
        await second.InvokeAsync("Unsubscribe", game.Code);
        var snapshot = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        snapshot.GetProperty("members")[0].GetProperty("status").GetString().Should().Be("disconnected");
        var member = snapshot.GetProperty("members")[0];
        member.GetProperty("reconnectDeadline").GetDateTimeOffset().Should().BeCloseTo(clock.Now.AddMinutes(5), TimeSpan.FromMilliseconds(1));
        clock.Now = clock.Now.AddSeconds(299);
        var resumed = await second.InvokeAsync<JsonElement>("Resume", game.Code, active);
        resumed.GetProperty("subscribed").GetBoolean().Should().BeTrue();
        var restored = await host.GetFromJsonAsync<JsonElement>(game.Room);
        restored.GetProperty("currentPlayerId").GetGuid().Should().Be(snapshot.GetProperty("hostPlayerId").GetGuid());
        await second.InvokeAsync("Unsubscribe", game.Code);
        clock.Now = clock.Now.AddMinutes(5);
        var denied = await second.InvokeAsync<JsonElement>("Resume", game.Code, active);
        denied.GetProperty("unavailable").GetBoolean().Should().BeTrue();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while ((await guest.GetFromJsonAsync<JsonElement>(game.Room, timeout.Token)).GetProperty("hostPlayerId").GetGuid() != game.GuestId)
            await Task.Delay(200, timeout.Token);
    }

    [Test, NonParallelizable]
    public async Task GameLanguage_SoloPlayerFinishesAndNewMemberCanStartTheNextRound()
    {
        var events = new System.Collections.Concurrent.ConcurrentQueue<string>();
        using var listener = ObserveTransitions(events);
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var late = CreateClient(app, (await CreateProfileAsync(anonymous, "Late")).Token);
        var created = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), configuration = new
            { playerCapacity = 2, gameLanguage = "en", columns = new[] { new { id = "city", name = "Grad" } } } });
        var code = created.GetProperty("roomCode").GetString()!;
        var room = $"/api/rooms/{code}";
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        using var start = await host.PostAsJsonAsync(room + "/start", new { commandId = Guid.NewGuid() });
        var round = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot").GetProperty("round");
        var first = await guest.GetFromJsonAsync<JsonElement>(room);
        first.GetProperty("configuration").GetProperty("gameLanguage").GetString().Should().Be("en");
        first.GetProperty("configuration").GetProperty("columns")[0].GetProperty("name").GetString().Should().Be("City");
        var letter = round.GetProperty("letter").GetString();
        letter.Should().MatchRegex("^[A-Z]$");
        first.GetProperty("round").GetProperty("letter").GetString().Should().Be(letter);
        var path = $"{room}/rounds/{round.GetProperty("roundId").GetGuid()}";
        using var leave = await guest.PostAsJsonAsync(room + "/leave", new { commandId = Guid.NewGuid() });
        leave.EnsureSuccessStatusCode();
        using var submit = await host.PostAsJsonAsync(path + "/submit", new { commandId = Guid.NewGuid() });
        submit.EnsureSuccessStatusCode();
        var view = await host.GetFromJsonAsync<JsonElement>(room);
        view.GetProperty("phase").GetString().Should().Be("reviewing");
        clock.Now = clock.Now.AddSeconds(21);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while ((await host.GetFromJsonAsync<JsonElement>(room, timeout.Token)).GetProperty("phase").GetString() != "results")
            await Task.Delay(100, timeout.Token);
        using var ready = await host.PostAsJsonAsync(path + "/continue", new { commandId = Guid.NewGuid() });
        ready.EnsureSuccessStatusCode();
        var joined = await JoinRoomAsync(late, code, Guid.NewGuid());
        joined.GetProperty("phase").GetString().Should().Be("results");
        using var next = await late.PostAsJsonAsync(path + "/continue", new { commandId = Guid.NewGuid() });
        next.EnsureSuccessStatusCode();
        var fresh = await late.GetFromJsonAsync<JsonElement>(room);
        fresh.GetProperty("round").GetProperty("number").GetInt32().Should().Be(2);
        events.Should().Equal("game_rounds_completed_total");
        fresh.GetProperty("configuration").GetRawText().Should().Be(first.GetProperty("configuration").GetRawText());
        fresh.GetProperty("round").GetProperty("letter").GetString().Should().MatchRegex("^[A-Z]$");
        var hostView = await host.GetFromJsonAsync<JsonElement>(room);
        hostView.GetProperty("round").GetProperty("letter").GetString().Should().Be(fresh.GetProperty("round").GetProperty("letter").GetString());
    }

    [Test]
    public async Task Lifecycle_LateJoinAndUnconfirmedDepartureReleaseNextRound()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var late = CreateClient(app, (await CreateProfileAsync(anonymous, "Late")).Token);
        using var observer = CreateClient(app, (await CreateProfileAsync(anonymous, "Fourth")).Token);
        var created = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), configuration = new
            { playerCapacity = 4, columns = new[] { new { id = "city", name = "Grad" } } } });
        var code = created.GetProperty("roomCode").GetString()!;
        var room = $"/api/rooms/{code}";
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        using var start = await host.PostAsJsonAsync(room + "/start", new { commandId = Guid.NewGuid() });
        var round = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot").GetProperty("round");
        var path = $"{room}/rounds/{round.GetProperty("roundId").GetGuid()}";
        clock.Now = clock.Now.AddSeconds(10);
        var joined = await JoinRoomAsync(late, code, Guid.NewGuid());
        joined.GetProperty("round").GetProperty("endsAt").GetDateTimeOffset()
            .Should().BeCloseTo(round.GetProperty("endsAt").GetDateTimeOffset(), TimeSpan.FromMilliseconds(1));
        using var save = await late.PutAsJsonAsync(path + "/answers/city", new { commandId = Guid.NewGuid(), answer = "Niš" });
        save.EnsureSuccessStatusCode();
        foreach (var player in new[] { host, guest, late })
        {
            using var submit = await player.PostAsJsonAsync(path + "/submit", new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }
        var waiting = await JoinRoomAsync(observer, code, Guid.NewGuid());
        waiting.GetProperty("round").GetProperty("waitingForNext").GetBoolean().Should().BeTrue();
        clock.Now = clock.Now.AddSeconds(21);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while ((await observer.GetFromJsonAsync<JsonElement>(room, timeout.Token)).GetProperty("phase").GetString() != "results")
            await Task.Delay(150, timeout.Token);
        foreach (var player in new[] { host, guest, observer })
        {
            using var ready = await player.PostAsJsonAsync(path + "/continue", new { commandId = Guid.NewGuid() });
            ready.EnsureSuccessStatusCode();
        }
        using var leave = await late.PostAsJsonAsync(room + "/leave", new { commandId = Guid.NewGuid() });
        leave.EnsureSuccessStatusCode();
        var fresh = await observer.GetFromJsonAsync<JsonElement>(room);
        fresh.GetProperty("round").GetProperty("number").GetInt32().Should().Be(2);
        var results = await host.GetFromJsonAsync<JsonElement>(path + "/results");
        results.GetProperty("players").GetArrayLength().Should().Be(3);
    }
}
