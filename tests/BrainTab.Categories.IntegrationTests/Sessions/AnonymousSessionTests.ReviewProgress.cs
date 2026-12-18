using System.Net.Http.Json;
using System.Text.Json;
using System.Threading.Channels;
using FluentAssertions;
using Microsoft.AspNetCore.SignalR.Client;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [TestCase(true)]
    [TestCase(false)]
    public async Task ReviewProgress_RestoresPrivateVoteOrAdvancesThroughEmptyLastColumn(bool verifyVote)
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        var (_, token) = await CreateProfileAsync(anonymous, "Host");
        using var host = CreateClient(app, token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var created = await CreateRoomAsync(host, new
        {
            commandId = Guid.NewGuid(),
            configuration = new { playerCapacity = 2, roundDurationSeconds = 45,
                columns = new[] { new { id = "river", name = "Reka" }, new { id = "city", name = "Grad" } } }
        });
        var code = created.GetProperty("roomCode").GetString()!;
        var room = $"/api/rooms/{code}";
        var joined = await JoinRoomAsync(guest, code, Guid.NewGuid());
        var author = joined.GetProperty("currentPlayerId").GetGuid();
        using var start = await host.PostAsJsonAsync(room + "/start", new { commandId = Guid.NewGuid() });
        var round = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot").GetProperty("round");
        var path = $"{room}/rounds/{round.GetProperty("roundId").GetGuid()}";
        using var premature = await host.PostAsJsonAsync(path + "/continue", new { commandId = Guid.NewGuid() });
        ((int)premature.StatusCode).Should().Be(409);
        using var early = await host.GetAsync(path + "/results");
        ((int)early.StatusCode).Should().Be(409);
        using var save = await guest.PutAsJsonAsync(path + "/answers/river", new { commandId = Guid.NewGuid(), answer = "Dunav" });
        save.EnsureSuccessStatusCode();
        if (verifyVote)
        {
            using var second = await host.PutAsJsonAsync(path + "/answers/river", new { commandId = Guid.NewGuid(), answer = "Sava" });
            second.EnsureSuccessStatusCode();
        }
        await using var live = GameConnection(app, token);
        var ready = Channel.CreateUnbounded<JsonElement>();
        live.On<JsonElement>("ResultsReady", e => ready.Writer.TryWrite(e));
        var events = Channel.CreateUnbounded<JsonElement>();
        live.On<JsonElement>("RoundReviewStarted", e => events.Writer.TryWrite(e));
        live.On<JsonElement>("RoundReviewCompleted", e => events.Writer.TryWrite(e));
        await live.StartAsync();
        await live.InvokeAsync("Subscribe", code);
        foreach (var player in new[] { guest, host })
        {
            using var submit = await player.PostAsJsonAsync(path + "/submit", new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var first = await events.Reader.ReadAsync(timeout.Token);
        first.GetProperty("columnId").GetString().Should().Be("river");
        var votes = $"{path}/reviews/{author}/votes";
        using var vote = await host.PostAsJsonAsync(votes, new { commandId = Guid.NewGuid(), columnId = "river", accepted = false });
        vote.EnsureSuccessStatusCode();
        if (verifyVote)
        {
            using var returning = CreateClient(app, token);
            var snapshot = await returning.GetFromJsonAsync<JsonElement>(room);
            snapshot.GetProperty("round").GetProperty("review").GetProperty("answers").EnumerateArray().Single(a => a.GetProperty("authorId").GetGuid() == author).GetProperty("myVote").GetBoolean().Should().BeFalse();
            var other = await guest.GetFromJsonAsync<JsonElement>(path + "/reviews/current");
            other.GetProperty("answers").EnumerateArray().Single(a => a.GetProperty("authorId").GetGuid() == author).GetProperty("myVote").ValueKind.Should().Be(JsonValueKind.Null);
            return;
        }

        first.GetProperty("reviewEndsAt").GetDateTimeOffset().Should().BeCloseTo(clock.Now.AddSeconds(15), TimeSpan.FromMilliseconds(1));
        var next = await events.Reader.ReadAsync(timeout.Token);
        next.GetProperty("columnId").GetString().Should().Be("city");
        next.GetProperty("roomVersion").GetInt32().Should().Be(6);
        next.GetProperty("reviewEndsAt").GetDateTimeOffset().Should().BeCloseTo(clock.Now.AddSeconds(3), TimeSpan.FromMilliseconds(1));
        using var late = await host.PostAsJsonAsync(votes, new { commandId = Guid.NewGuid(), columnId = "river", accepted = true });
        ((int)late.StatusCode).Should().Be(409);
        clock.Now = next.GetProperty("reviewEndsAt").GetDateTimeOffset();
        var last = await events.Reader.ReadAsync(timeout.Token);
        last.GetProperty("roomVersion").GetInt32().Should().Be(7);
        last.GetProperty("eventId").GetGuid().Should().NotBeEmpty();
        var done = await guest.GetFromJsonAsync<JsonElement>(room);
        done.GetProperty("phase").GetString().Should().Be("results");
        done.GetProperty("round").GetProperty("review").ValueKind.Should().Be(JsonValueKind.Null);
        var results = await host.GetFromJsonAsync<JsonElement>(path + "/results");
        results.GetProperty("mock").GetBoolean().Should().BeFalse();
        results.GetProperty("players")[0].GetProperty("cells")[0].GetProperty("points").GetInt32().Should().Be(0);
        results.GetRawText().Should().Be(done.GetProperty("round").GetProperty("results").GetRawText());
        (await ready.Reader.ReadAsync(timeout.Token)).GetProperty("roomVersion").GetInt32().Should().Be(7);
        using var closed = await host.GetAsync(path + "/reviews/current");
        ((int)closed.StatusCode).Should().Be(409);

        var started = Channel.CreateUnbounded<JsonElement>();
        live.On<JsonElement>("RoundStarted", e => started.Writer.TryWrite(e));
        var command = new { commandId = Guid.NewGuid() };
        using var waiting = await guest.PostAsJsonAsync(path + "/continue", command);
        waiting.EnsureSuccessStatusCode();
        var receipt = await waiting.Content.ReadAsStringAsync();
        var snapshotAfter = await host.GetFromJsonAsync<JsonElement>(room);
        snapshotAfter.GetProperty("members").EnumerateArray().Single(m => m.GetProperty("playerId").GetGuid() == author)
            .GetProperty("readyForNext").GetBoolean().Should().BeTrue();
        using var duplicate = await guest.PostAsJsonAsync(path + "/continue", new { commandId = Guid.NewGuid() });
        duplicate.EnsureSuccessStatusCode();
        var lastCommand = new { commandId = Guid.NewGuid() };
        var responses = await Task.WhenAll(host.PostAsJsonAsync(path + "/continue", lastCommand),
            host.PostAsJsonAsync(path + "/continue", lastCommand));
        foreach (var response in responses) response.EnsureSuccessStatusCode();
        var notification = await started.Reader.ReadAsync(timeout.Token);
        notification.GetProperty("roomVersion").GetInt32().Should().Be(9);
        var fresh = await host.GetFromJsonAsync<JsonElement>(room);
        fresh.GetProperty("phase").GetString().Should().Be("answering");
        fresh.GetProperty("round").GetProperty("number").GetInt32().Should().Be(2);
        fresh.GetProperty("round").GetProperty("roundId").GetGuid().Should().Be(notification.GetProperty("roundId").GetGuid());
        fresh.GetProperty("members").EnumerateArray().Any(m => m.GetProperty("readyForNext").GetBoolean()).Should().BeFalse();
        using var replayed = await guest.PostAsJsonAsync(path + "/continue", command);
        (await replayed.Content.ReadAsStringAsync()).Should().Be(receipt);
        using var stale = await guest.PostAsJsonAsync(path + "/continue", new { commandId = Guid.NewGuid() });
        ((int)stale.StatusCode).Should().Be(409);
        var previous = await guest.GetFromJsonAsync<JsonElement>(path + "/results");
        previous.GetProperty("players").GetRawText().Should().Be(results.GetProperty("players").GetRawText());
    }
}
