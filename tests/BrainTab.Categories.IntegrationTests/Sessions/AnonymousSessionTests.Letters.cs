using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Domain.Rounds;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR.Client;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [Test]
    public async Task Letters_FilteredAlphabetSurvivesRestart()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        var token = (await CreateProfileAsync(anonymous, "Host")).Token;
        using var host = CreateClient(app, token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var created = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), configuration = new
        {
            gameLanguage = "sr-Latn", excludedLetters = new[] { "Ć", "Lj", "Dž" }
        } });
        var allowed = created.GetProperty("configuration").GetProperty("alphabet").EnumerateArray().Select(l => l.GetString()).ToArray();
        allowed.Should().NotContain("Ć").And.NotContain("Lj").And.NotContain("Dž");
        allowed.Should().Contain("Nj");
        var code = created.GetProperty("roomCode").GetString()!;
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        using var restarted = CreateApp(clock);
        using var restored = CreateClient(restarted, token);
        var snapshot = await restored.GetFromJsonAsync<JsonElement>("/api/rooms/" + code);
        snapshot.GetProperty("configuration").GetProperty("alphabet").EnumerateArray().Select(l => l.GetString())
            .Should().Equal(allowed);
    }

    [TestCase("Q")]
    [TestCase("A A")]
    [TestCase("A B C Č Ć D Dž Đ E F G H I J K L Lj M N Nj O P R S Š T U V Z Ž")]
    public async Task Letters_RejectInvalidAndEmptyPools(string excluded)
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var response = await host.PostAsJsonAsync("/api/rooms", new { commandId = Guid.NewGuid(),
            configuration = new { gameLanguage = "sr-Latn", excludedLetters = excluded.Split(' ') } });
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [TestCase("continue", false)]
    [TestCase("depart", true)]
    [TestCase("lease", true)]
    public async Task Letters_ExhaustionFinishesWithoutAnotherRound(string advancement, bool previewLetters)
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        var hostToken = (await CreateProfileAsync(anonymous, "Host")).Token;
        using var host = CreateClient(app, hostToken);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var thirdToken = (await CreateProfileAsync(anonymous, "Third")).Token;
        using var third = CreateClient(app, thirdToken);
        var created = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), configuration = new
        {
            gameLanguage = "en", previewLetters,
            excludedLetters = "B C D E F G H I J K L M N O P Q R S T U V W X Y Z".Split(' '),
            columns = new[] { new { id = "city", name = "City" } }
        } });
        var code = created.GetProperty("roomCode").GetString()!;
        var roomId = created.GetProperty("roomId").GetGuid();
        var path = $"/api/rooms/{code}";
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        var thirdJoins = advancement != "continue";
        if (thirdJoins) await JoinRoomAsync(third, code, Guid.NewGuid());
        using var start = await host.PostAsJsonAsync(path + "/start", new { commandId = Guid.NewGuid() });
        start.EnsureSuccessStatusCode();
        var started = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot");
        var round = started.GetProperty("round");
        round.GetProperty("letter").GetString().Should().Be("A");
        var roundId = round.GetProperty("roundId").GetGuid();
        var roundPath = $"{path}/rounds/{roundId}";
        if (previewLetters)
        {
            round.GetProperty("canRedraw").GetBoolean().Should().BeFalse();
            using var confirm = await host.PostAsJsonAsync(roundPath + "/letter-preview", new { commandId = Guid.NewGuid(), redraw = false });
            confirm.EnsureSuccessStatusCode();
        }
        using var saveHost = await host.PutAsJsonAsync(roundPath + "/answers/city", new { commandId = Guid.NewGuid(), answer = "Athens" });
        using var saveGuest = await guest.PutAsJsonAsync(roundPath + "/answers/city", new { commandId = Guid.NewGuid(), answer = "Amsterdam" });
        saveHost.EnsureSuccessStatusCode();
        saveGuest.EnsureSuccessStatusCode();
        foreach (var player in thirdJoins ? new[] { host, guest, third } : new[] { host, guest })
        {
            using var submit = await player.PostAsJsonAsync(roundPath + "/submit", new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }
        clock.Now = clock.Now.AddSeconds(21);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while ((await host.GetFromJsonAsync<JsonElement>(path, timeout.Token)).GetProperty("phase").GetString() != "results")
            await Task.Delay(100, timeout.Token);
        var beforeFinish = await host.GetFromJsonAsync<JsonElement>(roundPath + "/results");
        var points = beforeFinish.GetProperty("players").EnumerateArray().Select(player => player.GetProperty("total").GetInt32()).ToArray();
        points.Should().BeEquivalentTo(thirdJoins ? new[] { 10, 10, 0 } : new[] { 10, 10 });
        foreach (var player in new[] { host, guest })
        {
            using var ready = await player.PostAsJsonAsync(roundPath + "/continue", new { commandId = Guid.NewGuid() });
            ready.EnsureSuccessStatusCode();
        }
        if (advancement == "depart")
        {
            using var leave = await third.PostAsJsonAsync(path + "/leave", new { commandId = Guid.NewGuid() });
            leave.EnsureSuccessStatusCode();
        }
        else if (advancement == "lease")
        {
            await using var hub = GameConnection(app, thirdToken);
            await hub.StartAsync();
            var tab = Guid.NewGuid();
            await hub.InvokeAsync("TakeOver", code, tab);
            clock.Now = clock.Now.AddSeconds(45 + 301);
            using var leaseTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            while ((await host.GetFromJsonAsync<JsonElement>(path, leaseTimeout.Token)).GetProperty("phase").GetString() != "finished")
                await Task.Delay(200, leaseTimeout.Token);
        }
        var finished = await host.GetFromJsonAsync<JsonElement>(path);
        finished.GetProperty("phase").GetString().Should().Be("finished");
        finished.GetProperty("round").ValueKind.Should().Be(JsonValueKind.Null);
        using var restarted = CreateApp(clock);
        using var restored = CreateClient(restarted, hostToken);
        (await restored.GetFromJsonAsync<JsonElement>(path)).GetProperty("phase").GetString().Should().Be("finished");
        var afterFinish = await restored.GetFromJsonAsync<JsonElement>(roundPath + "/results");
        afterFinish.GetProperty("players").GetRawText().Should().Be(beforeFinish.GetProperty("players").GetRawText());
        await using var db = new CategoriesDbContext(_options);
        (await db.Set<Round>().CountAsync(r => r.RoomId == roomId)).Should().Be(1);
        (await db.Database.SqlQuery<int>($"""
            SELECT COUNT(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'RoundStarted' AND payload->>'roomId' = {roomId.ToString()}
            """).SingleAsync()).Should().Be(previewLetters ? 1 : 0);
        (await db.Database.SqlQuery<int>($"""
            SELECT COUNT(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'RoomLifecycle' AND payload->>'roomId' = {roomId.ToString()}
            AND payload->>'type' = 'GameFinished'
            """).SingleAsync()).Should().Be(1);
    }

    [Test]
    public async Task Letters_RedrawIsAtomicAndBothDisplayedLettersAreConsumed()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var created = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), configuration = new
        {
            gameLanguage = "en", previewLetters = true, roundDurationSeconds = 45,
            excludedLetters = "C D E F G H I J K L M N O P Q R S T U V W X Y Z".Split(' '),
            columns = new[] { new { id = "city", name = "City" } }
        } });
        var code = created.GetProperty("roomCode").GetString()!;
        var path = $"/api/rooms/{code}";
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        using var start = await host.PostAsJsonAsync(path + "/start", new { commandId = Guid.NewGuid() });
        var preview = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot");
        preview.GetProperty("phase").GetString().Should().Be("preview");
        var first = preview.GetProperty("round");
        var roundId = first.GetProperty("roundId").GetGuid();
        var letterPath = $"{path}/rounds/{roundId}/letter-preview";
        using var forbidden = await guest.PostAsJsonAsync(letterPath, new { commandId = Guid.NewGuid(), redraw = true });
        forbidden.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        using var saveBefore = await host.PutAsJsonAsync($"{path}/rounds/{roundId}/answers/city", new { commandId = Guid.NewGuid(), answer = "Athens" });
        saveBefore.StatusCode.Should().Be(HttpStatusCode.Conflict);
        var attempts = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ =>
            host.PostAsJsonAsync(letterPath, new { commandId = Guid.NewGuid(), redraw = true })));
        attempts.Select(response => response.StatusCode).Should().BeEquivalentTo([HttpStatusCode.OK, HttpStatusCode.Conflict]);
        foreach (var response in attempts) response.Dispose();
        var replacement = (await guest.GetFromJsonAsync<JsonElement>(path)).GetProperty("round");
        replacement.GetProperty("letter").GetString().Should().NotBe(first.GetProperty("letter").GetString());
        replacement.GetProperty("canRedraw").GetBoolean().Should().BeFalse();
        clock.Now = clock.Now.AddSeconds(3);
        var commandId = Guid.NewGuid();
        using var confirm = await host.PostAsJsonAsync(letterPath, new { commandId, redraw = false });
        confirm.EnsureSuccessStatusCode();
        var confirmed = (await confirm.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot");
        confirmed.GetProperty("phase").GetString().Should().Be("answering");
        confirmed.GetProperty("round").GetProperty("endsAt").GetDateTimeOffset()
            .Should().BeCloseTo(clock.Now.AddSeconds(45), TimeSpan.FromMilliseconds(2));
        using var replay = await host.PostAsJsonAsync(letterPath, new { commandId, redraw = false });
        (await replay.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot").GetRawText().Should().Be(confirmed.GetRawText());
        var lastLetter = replacement.GetProperty("letter").GetString();
        using var hostAnswer = await host.PutAsJsonAsync($"{path}/rounds/{roundId}/answers/city",
            new { commandId = Guid.NewGuid(), answer = lastLetter == "A" ? "Athens" : "Berlin" });
        using var guestAnswer = await guest.PutAsJsonAsync($"{path}/rounds/{roundId}/answers/city",
            new { commandId = Guid.NewGuid(), answer = lastLetter == "A" ? "Amsterdam" : "Belgrade" });
        hostAnswer.EnsureSuccessStatusCode();
        guestAnswer.EnsureSuccessStatusCode();
        foreach (var player in new[] { host, guest })
        {
            using var submit = await player.PostAsJsonAsync($"{path}/rounds/{roundId}/submit", new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }
        clock.Now = clock.Now.AddSeconds(21);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while ((await host.GetFromJsonAsync<JsonElement>(path, timeout.Token)).GetProperty("phase").GetString() != "results")
            await Task.Delay(100, timeout.Token);
        foreach (var player in new[] { host, guest })
        {
            using var ready = await player.PostAsJsonAsync($"{path}/rounds/{roundId}/continue", new { commandId = Guid.NewGuid() });
            ready.EnsureSuccessStatusCode();
        }
        var finished = await guest.GetFromJsonAsync<JsonElement>(path);
        finished.GetProperty("phase").GetString().Should().Be("finished");
        var result = await guest.GetFromJsonAsync<JsonElement>($"{path}/rounds/{roundId}/results");
        result.GetProperty("players").EnumerateArray().Select(player => player.GetProperty("total").GetInt32())
            .Should().Equal(10, 10);
        await using var db = new CategoriesDbContext(_options);
        var persisted = await db.Set<Round>().AsNoTracking().SingleAsync(round => round.Id == roundId);
        persisted.DiscardedLetter.Should().Be(first.GetProperty("letter").GetString());
        persisted.Letter.Should().Be(replacement.GetProperty("letter").GetString());
        var roomId = created.GetProperty("roomId").GetGuid();
        (await db.Set<Round>().CountAsync(round => round.RoomId == roomId)).Should().Be(1);
        (await db.Database.SqlQuery<int>($"""
            SELECT COUNT(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'RoundStarted' AND payload->>'roomId' = {roomId.ToString()}
            """).SingleAsync()).Should().Be(1);
    }

    [Test]
    public async Task Letters_PreviewAutoConfirmsAfterHostLeavesAndServerStartsFullTimer()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var third = CreateClient(app, (await CreateProfileAsync(anonymous, "Third")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), configuration = new
        { gameLanguage = "en", previewLetters = true, roundDurationSeconds = 45 } });
        var code = room.GetProperty("roomCode").GetString()!;
        var path = "/api/rooms/" + code;
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        await JoinRoomAsync(third, code, Guid.NewGuid());
        using var start = await host.PostAsJsonAsync(path + "/start", new { commandId = Guid.NewGuid() });
        var preview = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot");
        preview.GetProperty("phase").GetString().Should().Be("preview");
        using var leave = await host.PostAsJsonAsync(path + "/leave", new { commandId = Guid.NewGuid() });
        leave.EnsureSuccessStatusCode();
        clock.Now = clock.Now.AddSeconds(20);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        JsonElement current;
        do
        {
            current = await guest.GetFromJsonAsync<JsonElement>(path, timeout.Token);
            if (current.GetProperty("phase").GetString() == "answering") break;
            await Task.Delay(150, timeout.Token);
        } while (true);
        current.GetProperty("round").GetProperty("endsAt").GetDateTimeOffset()
            .Should().BeCloseTo(clock.Now.AddSeconds(45), TimeSpan.FromMilliseconds(2));
        current.GetProperty("round").GetProperty("letter").GetString()
            .Should().Be(preview.GetProperty("round").GetProperty("letter").GetString());
    }
}
