using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [Test]
    public async Task RoundResults_BackfillsOnceAcrossReplicasAndChecksMembership()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var outsider = CreateClient(app, (await CreateProfileAsync(anonymous, "Other")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var path = $"{game.Room}/rounds/{game.RoundId}/results";
        using var unauthorized = await anonymous.GetAsync(path);
        ((int)unauthorized.StatusCode).Should().Be(401);
        using var forbidden = await outsider.GetAsync(path);
        ((int)forbidden.StatusCode).Should().Be(403);
        using var missing = await host.GetAsync($"{game.Room}/rounds/{Guid.NewGuid()}/results");
        ((int)missing.StatusCode).Should().Be(404);
        using var save = await guest.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Niš" });
        save.EnsureSuccessStatusCode();
        foreach (var client in new[] { guest, host })
        {
            using var submit = await client.PostAsJsonAsync($"{game.Room}/rounds/{game.RoundId}/submit",
                new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }

        using var replica = CreateApp(clock);
        using var second = CreateClient(replica);
        await using var db = new CategoriesDbContext(_options);
        // Reproduce a round completed before the scoring migration.
        await db.Database.ExecuteSqlAsync($"""
            UPDATE rounds SET review_completed_at = {clock.Now}, review_ends_at = NULL WHERE id = {game.RoundId}
            """);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        while (true)
        {
            using var response = await host.GetAsync(path, timeout.Token);
            if (response.IsSuccessStatusCode) break;
            ((int)response.StatusCode).Should().Be(409);
            await Task.Delay(100, timeout.Token);
        }
        var results = await guest.GetFromJsonAsync<JsonElement>(path);
        results.GetProperty("stateVersion").GetInt32().Should().Be(6);
        var winner = results.GetProperty("players")[0];
        winner.GetProperty("playerId").GetGuid().Should().Be(game.GuestId);
        winner.GetProperty("total").GetInt32().Should().Be(20);
        winner.GetProperty("cells")[0].GetProperty("points").GetInt32().Should().Be(20);
        winner.GetProperty("cells")[0].GetProperty("reason").GetString().Should().Be("unique");
        var empty = results.GetProperty("players").EnumerateArray()
            .Single(player => player.GetProperty("total").GetInt32() == 0)
            .GetProperty("cells")[0];
        empty.GetProperty("answer").GetString().Should().BeEmpty();
        empty.GetProperty("points").GetInt32().Should().Be(0);
        empty.GetProperty("reason").GetString().Should().Be("empty");
        empty.GetProperty("example").GetString().Should().NotBeNullOrWhiteSpace("the result payload was {0}", results.GetRawText());
        var refreshed = await guest.GetFromJsonAsync<JsonElement>(path);
        refreshed.GetProperty("players").GetRawText().Should().Be(results.GetProperty("players").GetRawText());
        var refreshedRoom = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        refreshedRoom.GetProperty("round").GetProperty("results").GetProperty("players").GetRawText()
            .Should().Be(results.GetProperty("players").GetRawText());
        (await db.Database.SqlQuery<int>($"""
            SELECT count(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'ResultsReady' AND payload->>'roundId' = {game.RoundId.ToString()}
            """).SingleAsync()).Should().Be(1);

        var continuation = $"{game.Room}/rounds/{game.RoundId}/continue";
        using var denied = await outsider.PostAsJsonAsync(continuation, new { commandId = Guid.NewGuid() });
        ((int)denied.StatusCode).Should().Be(403);
        var confirmations = await Task.WhenAll(new[] { host, guest }.Select(async player =>
        {
            using var response = await player.PostAsJsonAsync(continuation, new { commandId = Guid.NewGuid() });
            response.EnsureSuccessStatusCode();
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }));
        confirmations.Select(c => c.GetProperty("waitingFor").GetArrayLength()).Order().Should().Equal(0, 1);
        var started = confirmations.Single(c => c.GetProperty("nextRoundId").ValueKind == JsonValueKind.String);
        var next = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        next.GetProperty("stateVersion").GetInt32().Should().Be(8);
        next.GetProperty("round").GetProperty("roundId").GetGuid().Should().Be(started.GetProperty("nextRoundId").GetGuid());
        next.GetProperty("round").GetProperty("number").GetInt32().Should().Be(2);
    }

    [Test]
    public async Task StandingsKeepCompletedRoundScoresAcrossLateJoinDepartureAndFinish()
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        var hostToken = (await CreateProfileAsync(anonymous, "Host")).Token;
        using var host = CreateClient(app, hostToken);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var late = CreateClient(app, (await CreateProfileAsync(anonymous, "Late")).Token);
        using var extra = CreateClient(app, (await CreateProfileAsync(anonymous, "Extra")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var initial = await host.GetFromJsonAsync<JsonElement>(game.Room);
        var hostId = initial.GetProperty("currentPlayerId").GetGuid();

        async Task Submit(HttpClient player, Guid roundId)
        {
            using var response = await player.PostAsJsonAsync($"{game.Room}/rounds/{roundId}/submit",
                new { commandId = Guid.NewGuid() });
            response.EnsureSuccessStatusCode();
        }
        async Task Save(HttpClient player, Guid roundId, string answer)
        {
            using var response = await player.PutAsJsonAsync($"{game.Room}/rounds/{roundId}/answers/city",
                new { commandId = Guid.NewGuid(), answer });
            response.EnsureSuccessStatusCode();
        }
        async Task CompleteReview(Guid roundId)
        {
            await using var db = new CategoriesDbContext(_options);
            // Existing completion/backfill path scores this reviewed round exactly once.
            await db.Database.ExecuteSqlAsync($"""
                UPDATE rounds SET review_completed_at = {clock.Now}, review_ends_at = NULL WHERE id = {roundId}
                """);
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            while (true)
            {
                using var response = await host.GetAsync($"{game.Room}/rounds/{roundId}/results", timeout.Token);
                if (response.IsSuccessStatusCode) break;
                ((int)response.StatusCode).Should().Be(409);
                await Task.Delay(100, timeout.Token);
            }
        }
        static Dictionary<Guid, (int Total, int Rank)> Totals(JsonElement snapshot) =>
            snapshot.GetProperty("standings").EnumerateArray().ToDictionary(
                p => p.GetProperty("playerId").GetGuid(),
                p => (p.GetProperty("total").GetInt32(), p.GetProperty("rank").GetInt32()));

        await Save(guest, game.RoundId, "Niš");
        await Submit(host, game.RoundId);
        await Submit(guest, game.RoundId);
        var joinedLate = await JoinRoomAsync(late, game.Code, Guid.NewGuid());
        var lateId = joinedLate.GetProperty("currentPlayerId").GetGuid();
        joinedLate.GetProperty("round").GetProperty("waitingForNext").GetBoolean().Should().BeTrue();
        await CompleteReview(game.RoundId);
        await using (var historical = new CategoriesDbContext(_options))
        {
            // Simulate an already saved score from the previous 10-point-only rule.
            await historical.Database.ExecuteSqlAsync($"""
                UPDATE round_player_results SET total_score = 10 WHERE round_id = {game.RoundId} AND member_id = {game.GuestId}
                """);
            await historical.Database.ExecuteSqlAsync($"""
                UPDATE round_answer_results SET points = 10 WHERE round_id = {game.RoundId} AND member_id = {game.GuestId} AND category_key = 'city'
                """);
        }
        var first = await host.GetFromJsonAsync<JsonElement>(game.Room);
        Totals(first).Should().BeEquivalentTo(new Dictionary<Guid, (int, int)> { [game.GuestId] = (10, 1), [hostId] = (0, 2) });
        var firstResults = first.GetProperty("round").GetProperty("results").GetProperty("players").GetRawText();

        using var left = await guest.PostAsJsonAsync(game.Room + "/leave", new { commandId = Guid.NewGuid() });
        left.EnsureSuccessStatusCode();
        foreach (var player in new[] { host, late })
        {
            using var ready = await player.PostAsJsonAsync($"{game.Room}/rounds/{game.RoundId}/continue",
                new { commandId = Guid.NewGuid() });
            ready.EnsureSuccessStatusCode();
        }
        var second = await host.GetFromJsonAsync<JsonElement>(game.Room);
        var secondId = second.GetProperty("round").GetProperty("roundId").GetGuid();
        secondId.Should().NotBe(game.RoundId);
        var joinedExtra = await JoinRoomAsync(extra, game.Code, Guid.NewGuid());
        var extraId = joinedExtra.GetProperty("currentPlayerId").GetGuid();
        await Save(host, secondId, "Atina");
        await Save(late, secondId, "Apatin");
        await Submit(host, secondId);
        await Submit(late, secondId);
        await Submit(extra, secondId);
        await CompleteReview(secondId);

        var totals = new Dictionary<Guid, (int, int)>
        {
            [hostId] = (10, 1), [game.GuestId] = (10, 1), [lateId] = (10, 1), [extraId] = (0, 4)
        };
        var scored = await host.GetFromJsonAsync<JsonElement>(game.Room);
        Totals(scored).Should().BeEquivalentTo(totals);
        scored.GetProperty("round").GetProperty("results").GetProperty("players").EnumerateArray()
            .Select(p => p.GetProperty("playerId").GetGuid()).Should().NotContain(game.GuestId);
        var historic = await host.GetFromJsonAsync<JsonElement>($"{game.Room}/rounds/{game.RoundId}/results");
        historic.GetProperty("players").GetRawText().Should().Be(firstResults);

        // A distinct request scope and same session must not duplicate or lose earned points.
        using var replica = CreateApp(clock);
        using var reloaded = CreateClient(replica, hostToken);
        (await reloaded.GetFromJsonAsync<JsonElement>(game.Room)).GetProperty("currentPlayerId").GetGuid().Should().Be(hostId);
        Totals(await reloaded.GetFromJsonAsync<JsonElement>(game.Room)).Should().BeEquivalentTo(totals);
        using var stop = await reloaded.PostAsJsonAsync(game.Room + "/finish", new { commandId = Guid.NewGuid() });
        stop.EnsureSuccessStatusCode();
        var finished = await host.GetFromJsonAsync<JsonElement>(game.Room);
        finished.GetProperty("phase").GetString().Should().Be("finished");
        finished.GetProperty("round").ValueKind.Should().Be(JsonValueKind.Null);
        Totals(finished).Should().BeEquivalentTo(totals);

        var newRoom = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        Totals(newRoom).Should().BeEmpty();
    }
}
