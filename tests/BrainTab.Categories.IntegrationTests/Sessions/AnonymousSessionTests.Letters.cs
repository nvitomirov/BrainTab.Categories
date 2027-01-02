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
        var commandId = Guid.NewGuid();
        var request = new { commandId, pronounceableCode = true, configuration = new
        {
            gameLanguage = "sr-Latn", excludedLetters = new[] { "Ć", "Lj", "Dž" }, previewLetters = true
        } };
        var created = await CreateRoomAsync(host, request);
        var allowed = created.GetProperty("configuration").GetProperty("alphabet").EnumerateArray().Select(l => l.GetString()).ToArray();
        allowed.Should().NotContain("Ć").And.NotContain("Lj").And.NotContain("Dž");
        allowed.Should().Contain("Nj");
        var code = created.GetProperty("roomCode").GetString()!;
        code.Should().MatchRegex("^(?:[BCDFGJKLMNPRSTVZ][AEIOU]){5}$");
        var replay = await CreateRoomAsync(host, request);
        replay.GetProperty("roomCode").GetString().Should().Be(code);
        replay.GetProperty("configuration").GetRawText().Should().Be(created.GetProperty("configuration").GetRawText());
        foreach (var change in new[]
        {
            new { commandId, pronounceableCode = false, configuration = request.configuration },
            new { commandId, pronounceableCode = true, configuration = new
                { gameLanguage = "sr-Latn", excludedLetters = new[] { "Ć", "Lj", "Dž" }, previewLetters = false } },
            new { commandId, pronounceableCode = true, configuration = new
                { gameLanguage = "sr-Latn", excludedLetters = new[] { "Ć", "Lj" }, previewLetters = true } }
        })
        {
            using var conflict = await host.PostAsJsonAsync("/api/rooms", change);
            conflict.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }
        await JoinRoomAsync(guest, code.ToLowerInvariant(), Guid.NewGuid());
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
            excludedLetters = "C D E F G H I J K L M N O P Q R S T U V W X Y Z".Split(' '),
            columns = new[] { new { id = "city", name = "City" } }
        } });
        var code = created.GetProperty("roomCode").GetString()!;
        var roomId = created.GetProperty("roomId").GetGuid();
        var path = $"/api/rooms/{code}";
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        var thirdJoins = advancement != "continue";
        if (thirdJoins) await JoinRoomAsync(third, code, Guid.NewGuid());
        var players = thirdJoins ? new[] { host, guest, third } : new[] { host, guest };
        using var start = await host.PostAsJsonAsync(path + "/start", new { commandId = Guid.NewGuid() });
        start.EnsureSuccessStatusCode();
        var started = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot");
        var first = await ScoreRound(started, soleAnswer: false);
        first.Letter.Should().BeOneOf("A", "B");
        var firstPoints = Scores(first.Results);
        firstPoints.Should().BeEquivalentTo(thirdJoins ? new[] { 10, 10, 0 } : new[] { 10, 10 });
        foreach (var player in players)
        {
            using var ready = await player.PostAsJsonAsync(first.Path + "/continue", new { commandId = Guid.NewGuid() });
            ready.EnsureSuccessStatusCode();
        }

        // The actual second/last reserved letter must differ, score the 20-point sole answer,
        // and combine with the earlier round, even if the last unready member leaves or expires.
        var secondSnapshot = await host.GetFromJsonAsync<JsonElement>(path);
        secondSnapshot.GetProperty("round").GetProperty("number").GetInt32().Should().Be(2);
        var last = await ScoreRound(secondSnapshot, soleAnswer: true);
        last.Letter.Should().BeOneOf("A", "B").And.NotBe(first.Letter);
        Scores(last.Results).Should().BeEquivalentTo(thirdJoins ? new[] { 20, 0, 0 } : new[] { 20, 0 });
        var standings = last.Snapshot.GetProperty("standings");
        standings.EnumerateArray().Select(p => p.GetProperty("total").GetInt32())
            .Should().Equal(thirdJoins ? new[] { 30, 10, 0 } : new[] { 30, 10 });
        standings[0].GetProperty("playerId").GetGuid().Should().Be(created.GetProperty("currentPlayerId").GetGuid());
        foreach (var player in new[] { host, guest })
        {
            using var ready = await player.PostAsJsonAsync(last.Path + "/continue", new { commandId = Guid.NewGuid() });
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
        finished.GetProperty("standings").GetRawText().Should().Be(standings.GetRawText());
        using var restarted = CreateApp(clock);
        using var restored = CreateClient(restarted, hostToken);
        var reopened = await restored.GetFromJsonAsync<JsonElement>(path);
        reopened.GetProperty("phase").GetString().Should().Be("finished");
        reopened.GetProperty("round").ValueKind.Should().Be(JsonValueKind.Null);
        reopened.GetProperty("standings").GetRawText().Should().Be(standings.GetRawText());
        var afterFinish = await restored.GetFromJsonAsync<JsonElement>(last.Path + "/results");
        afterFinish.GetProperty("players").GetRawText().Should().Be(last.Results.GetProperty("players").GetRawText());
        await using var db = new CategoriesDbContext(_options);
        (await db.Set<Round>().CountAsync(r => r.RoomId == roomId)).Should().Be(2);
        (await db.Database.SqlQuery<int>($"""
            SELECT COUNT(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'RoundStarted' AND payload->>'roomId' = {roomId.ToString()}
            """).SingleAsync()).Should().Be(previewLetters ? 2 : 1);
        (await db.Database.SqlQuery<int>($"""
            SELECT COUNT(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'RoomLifecycle' AND payload->>'roomId' = {roomId.ToString()}
            AND payload->>'type' = 'GameFinished'
            """).SingleAsync()).Should().Be(1);

        async Task<(string Path, string Letter, JsonElement Results, JsonElement Snapshot)> ScoreRound(JsonElement snapshot, bool soleAnswer)
        {
            var round = snapshot.GetProperty("round");
            var letter = round.GetProperty("letter").GetString()!;
            var roundPath = $"{path}/rounds/{round.GetProperty("roundId").GetGuid()}";
            if (previewLetters)
            {
                snapshot.GetProperty("phase").GetString().Should().Be("preview");
                round.GetProperty("canRedraw").GetBoolean().Should().Be(!soleAnswer);
                using var confirm = await host.PostAsJsonAsync(roundPath + "/letter-preview", new { commandId = Guid.NewGuid(), redraw = false });
                confirm.EnsureSuccessStatusCode();
            }
            using var saveHost = await host.PutAsJsonAsync(roundPath + "/answers/city",
                new { commandId = Guid.NewGuid(), answer = letter == "A" ? "Athens" : "Berlin" });
            saveHost.EnsureSuccessStatusCode();
            if (!soleAnswer)
            {
                using var saveGuest = await guest.PutAsJsonAsync(roundPath + "/answers/city",
                    new { commandId = Guid.NewGuid(), answer = letter == "A" ? "Amsterdam" : "Belgrade" });
                saveGuest.EnsureSuccessStatusCode();
            }
            foreach (var player in players)
            {
                using var submit = await player.PostAsJsonAsync(roundPath + "/submit", new { commandId = Guid.NewGuid() });
                submit.EnsureSuccessStatusCode();
            }
            clock.Now = clock.Now.AddSeconds(21);
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            JsonElement scored;
            do
            {
                scored = await host.GetFromJsonAsync<JsonElement>(path, timeout.Token);
                if (scored.GetProperty("phase").GetString() == "results") break;
                await Task.Delay(100, timeout.Token);
            } while (true);
            var results = await host.GetFromJsonAsync<JsonElement>(roundPath + "/results");
            return (roundPath, letter, results, scored);
        }

        static int[] Scores(JsonElement results) => results.GetProperty("players").EnumerateArray()
            .Select(player => player.GetProperty("total").GetInt32()).ToArray();
    }

    [Test]
    public async Task Letters_RedrawIsAtomicAndBothDisplayedLettersAreConsumed()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        var guestToken = (await CreateProfileAsync(anonymous, "Guest")).Token;
        using var guest = CreateClient(app, guestToken);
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
        hostAnswer.EnsureSuccessStatusCode();
        foreach (var player in new[] { host, guest })
        {
            using var submit = await player.PostAsJsonAsync($"{path}/rounds/{roundId}/submit", new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }
        clock.Now = clock.Now.AddSeconds(21);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while ((await host.GetFromJsonAsync<JsonElement>(path, timeout.Token)).GetProperty("phase").GetString() != "results")
            await Task.Delay(100, timeout.Token);
        var scored = await guest.GetFromJsonAsync<JsonElement>(path);
        var standings = scored.GetProperty("standings");
        standings.EnumerateArray().Select(p => p.GetProperty("total").GetInt32()).Should().Equal(20, 0);
        standings[0].GetProperty("playerId").GetGuid().Should().Be(created.GetProperty("currentPlayerId").GetGuid());
        foreach (var player in new[] { host, guest })
        {
            using var ready = await player.PostAsJsonAsync($"{path}/rounds/{roundId}/continue", new { commandId = Guid.NewGuid() });
            ready.EnsureSuccessStatusCode();
        }
        var finished = await guest.GetFromJsonAsync<JsonElement>(path);
        finished.GetProperty("phase").GetString().Should().Be("finished");
        finished.GetProperty("round").ValueKind.Should().Be(JsonValueKind.Null);
        finished.GetProperty("standings").GetRawText().Should().Be(standings.GetRawText());
        using var restarted = CreateApp(clock);
        using var restored = CreateClient(restarted, guestToken);
        var reopened = await restored.GetFromJsonAsync<JsonElement>(path);
        reopened.GetProperty("phase").GetString().Should().Be("finished");
        reopened.GetProperty("standings").GetRawText().Should().Be(standings.GetRawText());
        var result = await guest.GetFromJsonAsync<JsonElement>($"{path}/rounds/{roundId}/results");
        result.GetProperty("players").EnumerateArray().Select(player => player.GetProperty("total").GetInt32())
            .Should().Equal(20, 0);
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
