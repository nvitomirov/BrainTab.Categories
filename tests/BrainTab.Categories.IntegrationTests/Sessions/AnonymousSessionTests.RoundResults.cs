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
        winner.GetProperty("total").GetInt32().Should().Be(10);
        winner.GetProperty("cells")[0].GetProperty("reason").GetString().Should().Be("unique");
        (await db.Database.SqlQuery<int>($"""
            SELECT count(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'ResultsReady' AND payload->>'roundId' = {game.RoundId.ToString()}
            """).SingleAsync()).Should().Be(1);
    }
}
