using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [Test]
    public async Task Recovery_RestartPreservesPrivateSaveAndProcessesOverdueRoundOnce()
    {
        var clock = new TestClock(StartedAt);
        var edit = new { commandId = Guid.NewGuid(), answer = "Niš" };
        Game game;
        string owner, other;
        DateTimeOffset deadline;
        using (var first = CreateApp(clock))
        {
            using var anon = CreateClient(first);
            owner = (await CreateProfileAsync(anon, "Host")).Token;
            other = (await CreateProfileAsync(anon, "Guest")).Token;
            using var host = CreateClient(first, owner);
            using var guest = CreateClient(first, other);
            game = await StartForAnswersAsync(host, guest);
            using var lost = await host.PutAsJsonAsync(game.Answers + "/city", edit);
            lost.EnsureSuccessStatusCode();
        }

        using (var second = CreateApp(clock))
        {
            using var host = CreateClient(second, owner);
            using var guest = CreateClient(second, other);
            var mine = (await host.GetFromJsonAsync<JsonElement>(game.Room)).GetProperty("round");
            deadline = mine.GetProperty("endsAt").GetDateTimeOffset();
            mine.GetProperty("myAnswers")[0].GetProperty("answer").GetString().Should().Be(edit.answer);
            var theirs = await guest.GetFromJsonAsync<JsonElement>(game.Room);
            theirs.GetProperty("round").GetProperty("myAnswers").GetArrayLength().Should().Be(0);
            using var newer = await host.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Rim" });
            newer.EnsureSuccessStatusCode();
            using var replay = await host.PutAsJsonAsync(game.Answers + "/city", edit);
            replay.EnsureSuccessStatusCode();
            (await replay.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("answer").GetString().Should().Be(edit.answer);
            var current = await host.GetFromJsonAsync<JsonElement>(game.Room);
            current.GetProperty("round").GetProperty("myAnswers")[0].GetProperty("answer").GetString().Should().Be("Rim");
        }

        clock.Now = deadline.AddSeconds(1);
        using var restarted = CreateApp(clock);
        using var client = CreateClient(restarted, owner);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await using var db = new CategoriesDbContext(_options);
        while (!await db.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM outbox_messages WHERE event_type = 'RoundReviewStarted'
              AND payload->>'roundId' = {game.RoundId.ToString()} AND processed_at IS NOT NULL) AS "Value"
            """).SingleAsync(timeout.Token))
            await Task.Delay(150, timeout.Token);
        var snapshot = await client.GetFromJsonAsync<JsonElement>(game.Room);
        snapshot.GetProperty("phase").GetString().Should().Be("reviewing");
        var review = snapshot.GetProperty("round").GetProperty("review");
        review.GetProperty("endsAt").GetDateTimeOffset().Should().BeAfter(clock.Now);
        await AssertOneReviewAsync(game);
    }

    [Test]
    public async Task Recovery_ReplacedTabCannotResumeOrSaveWhenTheActiveTabDisconnects()
    {
        using var app = CreateApp(new TestClock(DateTimeOffset.UtcNow));
        using var anon = CreateClient(app);
        var owner = (await CreateProfileAsync(anon, "Host")).Token;
        using var host = CreateClient(app, owner);
        using var guest = CreateClient(app, (await CreateProfileAsync(anon, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        await using var first = GameConnection(app, owner);
        await using var second = GameConnection(app, owner);
        await first.StartAsync();
        await second.StartAsync();
        var stale = Guid.NewGuid();
        var active = Guid.NewGuid();
        await first.InvokeAsync("TakeOver", game.Code, stale);
        await second.InvokeAsync("TakeOver", game.Code, active);
        await second.InvokeAsync("Unsubscribe", game.Code);
        var denied = await first.InvokeAsync<JsonElement>("Resume", game.Code, stale);
        denied.GetProperty("replaced").GetBoolean().Should().BeTrue();
        var resumed = await second.InvokeAsync<JsonElement>("Resume", game.Code, active);
        resumed.GetProperty("subscribed").GetBoolean().Should().BeTrue();
        host.DefaultRequestHeaders.Add("X-Game-Tab", stale.ToString());
        using var write = await host.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Niš" });
        write.StatusCode.Should().Be(HttpStatusCode.Conflict);
        var conflict = await write.Content.ReadFromJsonAsync<JsonElement>();
        conflict.GetProperty("code").GetString().Should().Be("INACTIVE_GAME_TAB");
    }

    [Test]
    public async Task Recovery_SubmissionRacingDepartureStartsOnlyOneReview()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anon = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anon, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anon, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var submit = host.PostAsJsonAsync($"{game.Room}/rounds/{game.RoundId}/submit", new { commandId = Guid.NewGuid() });
        var leave = guest.PostAsJsonAsync(game.Room + "/leave", new { commandId = Guid.NewGuid() });
        await Task.WhenAll(submit, leave);
        using var submitted = (await submit).EnsureSuccessStatusCode();
        using var left = (await leave).EnsureSuccessStatusCode();
        var snapshot = await host.GetFromJsonAsync<JsonElement>(game.Room);
        snapshot.GetProperty("phase").GetString().Should().Be("reviewing");
        await AssertOneReviewAsync(game);
    }

    [Test]
    public async Task Recovery_FinishAtDeadlineWinsOverLateSubmissionAndStopsFurtherTransitions()
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anon = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anon, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anon, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var room = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        clock.Now = room.GetProperty("round").GetProperty("endsAt").GetDateTimeOffset();
        var finish = host.PostAsJsonAsync(game.Room + "/finish", new { commandId = Guid.NewGuid() });
        var late = guest.PostAsJsonAsync($"{game.Room}/rounds/{game.RoundId}/submit", new { commandId = Guid.NewGuid() });
        await Task.WhenAll(finish, late);
        using var finished = (await finish).EnsureSuccessStatusCode();
        using var rejected = await late;
        rejected.StatusCode.Should().BeOneOf(HttpStatusCode.Forbidden, HttpStatusCode.Conflict);
        var snapshot = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        snapshot.GetProperty("phase").GetString().Should().Be("finished");
        snapshot.GetProperty("round").ValueKind.Should().Be(JsonValueKind.Null);
        using var edit = await guest.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Paris" });
        edit.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        var after = await host.GetFromJsonAsync<JsonElement>(game.Room);
        after.GetProperty("stateVersion").GetInt32().Should().Be(snapshot.GetProperty("stateVersion").GetInt32());
    }

    [Test]
    public async Task Recovery_ResumeReadsCurrentMembershipAndOnlyTheReturningPlayersDraft()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anon = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anon, "Ana")).Token);
        var token = (await CreateProfileAsync(anon, "Marko")).Token;
        using var guest = CreateClient(app, token);
        using var newcomer = CreateClient(app, (await CreateProfileAsync(anon, "Iva")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var tab = Guid.NewGuid();
        guest.DefaultRequestHeaders.Add("X-Game-Tab", tab.ToString());
        await using var live = GameConnection(app, token);
        await live.StartAsync();
        await live.InvokeAsync("TakeOver", game.Code, tab);
        using var hostEdit = await host.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Amsterdam" });
        using var guestEdit = await guest.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Atina" });
        hostEdit.EnsureSuccessStatusCode();
        guestEdit.EnsureSuccessStatusCode();
        var before = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        await live.InvokeAsync("Unsubscribe", game.Code);
        await live.StopAsync();

        newcomer.DefaultRequestHeaders.Add("X-Mock-Player", "host");
        using var denied = await newcomer.GetAsync(game.Room);
        denied.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        await JoinRoomAsync(newcomer, game.Code, Guid.NewGuid());
        clock.Now = clock.Now.AddSeconds(5);
        await live.StartAsync();
        var resumed = await live.InvokeAsync<JsonElement>("Resume", game.Code, tab);
        resumed.GetProperty("subscribed").GetBoolean().Should().BeTrue();

        guest.DefaultRequestHeaders.Add("X-Mock-Player", "host");
        var snapshot = await guest.GetFromJsonAsync<JsonElement>(game.Room + "?phase=reviewing");
        var current = await host.GetFromJsonAsync<JsonElement>(game.Room);
        snapshot.GetProperty("mock").GetBoolean().Should().BeFalse();
        snapshot.GetProperty("currentPlayerId").GetGuid().Should().Be(game.GuestId);
        snapshot.GetProperty("members").GetArrayLength().Should().Be(3);
        snapshot.GetProperty("stateVersion").GetInt32().Should().BeGreaterThan(before.GetProperty("stateVersion").GetInt32())
            .And.Be(current.GetProperty("stateVersion").GetInt32());
        snapshot.GetProperty("phase").GetString().Should().Be("answering");
        var round = snapshot.GetProperty("round");
        round.GetProperty("roundId").GetGuid().Should().Be(game.RoundId);
        round.GetProperty("endsAt").GetDateTimeOffset().Should().Be(before.GetProperty("round").GetProperty("endsAt").GetDateTimeOffset());
        round.GetProperty("myAnswers").EnumerateArray().Single().GetProperty("answer").GetString().Should().Be("Atina");
        snapshot.GetRawText().Should().NotContain("Amsterdam");
        current.GetRawText().Should().Contain("Amsterdam").And.NotContain("Atina");
    }

    [Test]
    public async Task Recovery_ResumeAfterMissingReviewStartRestoresTheServerDeadline()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anon = CreateClient(app);
        var owner = (await CreateProfileAsync(anon, "Host")).Token;
        using var host = CreateClient(app, owner);
        using var guest = CreateClient(app, (await CreateProfileAsync(anon, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var path = $"{game.Room}/rounds/{game.RoundId}/submit";
        var tab = Guid.NewGuid();
        host.DefaultRequestHeaders.Add("X-Game-Tab", tab.ToString());
        await using var live = GameConnection(app, owner);
        await live.StartAsync();
        await live.InvokeAsync("TakeOver", game.Code, tab);
        using var first = await host.PostAsJsonAsync(path, new { commandId = Guid.NewGuid() });
        first.EnsureSuccessStatusCode();
        await live.InvokeAsync("Unsubscribe", game.Code);
        await live.StopAsync();
        using var last = await guest.PostAsJsonAsync(path, new { commandId = Guid.NewGuid() });
        last.EnsureSuccessStatusCode();
        var before = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        var deadline = before.GetProperty("round").GetProperty("review").GetProperty("endsAt").GetDateTimeOffset();
        clock.Now = clock.Now.AddSeconds(5);
        await live.StartAsync();
        var resumed = await live.InvokeAsync<JsonElement>("Resume", game.Code, tab);
        resumed.GetProperty("subscribed").GetBoolean().Should().BeTrue();
        var snapshot = await host.GetFromJsonAsync<JsonElement>(game.Room);
        snapshot.GetProperty("phase").GetString().Should().Be("reviewing");
        var round = snapshot.GetProperty("round");
        round.GetProperty("roundId").GetGuid().Should().Be(game.RoundId);
        round.GetProperty("review").GetProperty("endsAt").GetDateTimeOffset().Should().Be(deadline);
    }

    private async Task AssertOneReviewAsync(Game game)
    {
        await using var db = new CategoriesDbContext(_options);
        (await db.Database.SqlQuery<int>($"""
            SELECT count(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'RoundReviewStarted' AND payload->>'roundId' = {game.RoundId.ToString()}
            """).SingleAsync()).Should().Be(1);
    }
}
