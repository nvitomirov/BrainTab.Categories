using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [TestCase(false, false)]
    [TestCase(true, false)]
    [TestCase(false, true)]
    [TestCase(true, true)]
    public async Task Admission_RecoversMembershipBeforeFirstSignalRAttachmentWithoutLeaving(bool oldWordCode, bool targetWordCode)
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var oldHost = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var otherHost = CreateClient(app, (await CreateProfileAsync(anonymous, "Other")).Token);
        var token = (await CreateProfileAsync(anonymous, "Guest")).Token;
        using var guest = CreateClient(app, token);
        var old = await CreateRoomAsync(oldHost, new { commandId = Guid.NewGuid(), pronounceableCode = oldWordCode });
        var oldCode = old.GetProperty("roomCode").GetString()!;
        oldCode.Length.Should().Be(oldWordCode ? RoomCode.PronounceableLength : 6);
        var destination = await CreateRoomAsync(otherHost, new { commandId = Guid.NewGuid(), pronounceableCode = targetWordCode, configuration = new { playerCapacity = 2 } });
        var target = destination.GetProperty("roomCode").GetString()!;
        target.Length.Should().Be(targetWordCode ? RoomCode.PronounceableLength : 6);
        var joined = await JoinRoomAsync(guest, oldCode, Guid.NewGuid());
        var memberId = joined.GetProperty("currentPlayerId").GetGuid();
        // Simulate interruption after HTTP receipt, before any SignalR connection.
        await using var db = new CategoriesDbContext(_options);
        var lease = await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM room_connections WHERE member_id = {memberId}").SingleAsync();
        lease.Should().Be(0);
        clock.Now = clock.Now.AddMinutes(6);
        using var returning = CreateClient(app, token);
        using var conflict = await returning.PostAsJsonAsync($"/api/rooms/{target}/join", new { commandId = Guid.NewGuid() });
        conflict.StatusCode.Should().Be(HttpStatusCode.Conflict);
        var body = await conflict.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("code").GetString().Should().Be("ACTIVE_ROOM_MEMBERSHIP");
        body.GetProperty("currentRoomCode").GetString().Should().Be(oldCode);

        // Only that participant receives the recovery code, and no room state changes on conflict.
        using var forbidden = await otherHost.GetAsync($"/api/rooms/{oldCode}");
        forbidden.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await oldHost.GetFromJsonAsync<JsonElement>($"/api/rooms/{oldCode}")).GetProperty("stateVersion").GetInt32()
            .Should().Be(joined.GetProperty("stateVersion").GetInt32());
        (await otherHost.GetFromJsonAsync<JsonElement>($"/api/rooms/{target}")).GetProperty("members").GetArrayLength().Should().Be(1);
        var restored = await returning.GetFromJsonAsync<JsonElement>($"/api/rooms/{oldCode}");
        restored.GetProperty("currentPlayerId").GetGuid().Should().Be(memberId);
        var replay = await JoinRoomAsync(returning, oldCode, Guid.NewGuid());
        replay.GetProperty("currentPlayerId").GetGuid().Should().Be(memberId);
        replay.GetProperty("stateVersion").GetInt32().Should().Be(joined.GetProperty("stateVersion").GetInt32());

        await using var hub = GameConnection(app, token);
        await hub.StartAsync();
        var tab = Guid.NewGuid();
        var resumed = await hub.InvokeAsync<JsonElement>("TakeOver", oldCode, tab);
        resumed.GetProperty("subscribed").GetBoolean().Should().BeTrue();
        using var filler = CreateClient(app, (await CreateProfileAsync(anonymous, "Filler")).Token);
        await JoinRoomAsync(filler, target, Guid.NewGuid());
        using var blocked = await returning.PostAsJsonAsync($"/api/rooms/{target}/join", new { commandId = Guid.NewGuid() });
        blocked.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await returning.GetFromJsonAsync<JsonElement>($"/api/rooms/{oldCode}")).GetProperty("currentPlayerId").GetGuid().Should().Be(memberId);

        returning.DefaultRequestHeaders.Add("X-Game-Tab", tab.ToString());
        using var leave = await returning.PostAsJsonAsync($"/api/rooms/{oldCode}/leave", new { commandId = Guid.NewGuid() });
        leave.EnsureSuccessStatusCode();
        using var full = await returning.PostAsJsonAsync($"/api/rooms/{target}/join", new { commandId = Guid.NewGuid() });
        full.StatusCode.Should().Be(HttpStatusCode.Conflict);
        var fullBody = await full.Content.ReadFromJsonAsync<JsonElement>();
        fullBody.GetProperty("code").GetString().Should().Be("ROOM_FULL");
        fullBody.TryGetProperty("currentRoomCode", out _).Should().BeFalse();
    }

    [Test]
    public async Task Admission_ClosedAndFinishedRoomsHaveDistinctSafeConflictCodes()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var outsider = CreateClient(app, (await CreateProfileAsync(anonymous, "Outsider")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        using var leave = await host.PostAsJsonAsync($"/api/rooms/{code}/leave", new { commandId = Guid.NewGuid() });
        leave.EnsureSuccessStatusCode();
        using var closed = await outsider.PostAsJsonAsync($"/api/rooms/{code}/join", new { commandId = Guid.NewGuid() });
        closed.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await closed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString().Should().Be("ROOM_CLOSED");
        var game = await StartForAnswersAsync(host, guest);
        using var finish = await host.PostAsJsonAsync(game.Room + "/finish", new { commandId = Guid.NewGuid() });
        finish.EnsureSuccessStatusCode();
        using var finished = await outsider.PostAsJsonAsync(game.Room + "/join", new { commandId = Guid.NewGuid() });
        finished.StatusCode.Should().Be(HttpStatusCode.Conflict);
        var body = await finished.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("code").GetString().Should().Be("ROOM_FINISHED");
        body.TryGetProperty("currentRoomCode", out _).Should().BeFalse();
    }
    [Test]
    public async Task Admission_ConnectedLeaseExpiryLetsTheFormerMemberJoinAnotherRoom()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var oldHost = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var otherHost = CreateClient(app, (await CreateProfileAsync(anonymous, "Other")).Token);
        var token = (await CreateProfileAsync(anonymous, "Guest")).Token;
        using var guest = CreateClient(app, token);
        var old = await CreateRoomAsync(oldHost, new { commandId = Guid.NewGuid() });
        var oldCode = old.GetProperty("roomCode").GetString()!;
        var target = (await CreateRoomAsync(otherHost, new { commandId = Guid.NewGuid() })).GetProperty("roomCode").GetString()!;
        var member = (await JoinRoomAsync(guest, oldCode, Guid.NewGuid())).GetProperty("currentPlayerId").GetGuid();
        await using var hub = GameConnection(app, token);
        await hub.StartAsync();
        var tab = Guid.NewGuid();
        await hub.InvokeAsync("TakeOver", oldCode, tab);
        clock.Now = clock.Now.AddSeconds(45 + 301);
        await using var db = new CategoriesDbContext(_options);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while (!await db.Set<RoomMember>().AnyAsync(m => m.Id == member && m.LeftAt != null, timeout.Token))
            await Task.Delay(200, timeout.Token);
        var next = await JoinRoomAsync(guest, target, Guid.NewGuid());
        next.GetProperty("roomCode").GetString().Should().Be(target);
        var prior = await oldHost.GetFromJsonAsync<JsonElement>($"/api/rooms/{oldCode}");
        prior.GetProperty("members").EnumerateArray().Single(m => m.GetProperty("playerId").GetGuid() == member)
            .GetProperty("isActive").GetBoolean().Should().BeFalse();
    }

    [Test, NonParallelizable]
    public async Task Admission_LogsOnlyTheApprovedErrorCodeNotTheRecoveryRoomCode()
    {
        using var output = new StringWriter();
        var original = Console.Out;
        string oldCode, targetCode;
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            using var app = CreateApp(new TestClock(StartedAt));
            using var anonymous = CreateClient(app);
            using var first = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
            using var second = CreateClient(app, (await CreateProfileAsync(anonymous, "Other")).Token);
            oldCode = (await CreateRoomAsync(first, new { commandId = Guid.NewGuid() })).GetProperty("roomCode").GetString()!;
            targetCode = (await CreateRoomAsync(second, new { commandId = Guid.NewGuid() })).GetProperty("roomCode").GetString()!;
            using var conflict = await first.PostAsJsonAsync($"/api/rooms/{targetCode}/join", new { commandId = Guid.NewGuid() });
            conflict.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }
        finally { Console.SetOut(original); }

        var events = output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line)).ToArray();
        var rejected = events.Single(entry => entry.GetProperty("eventName").GetString() == "RoomAdmissionRejected");
        rejected.GetProperty("errorCode").GetString().Should().Be("ACTIVE_ROOM_MEMBERSHIP");
        rejected.TryGetProperty("currentRoomCode", out _).Should().BeFalse();
        rejected.GetRawText().Should().NotContain("\"" + oldCode + "\"").And.NotContain("\"" + targetCode + "\"").And.NotContain("participantId");
    }

}
