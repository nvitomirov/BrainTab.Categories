using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [TestCase("anonymous", 401)]
    [TestCase("outsider", 403)]
    [TestCase("expired", 401)]
    [TestCase("missing-id", 400)]
    [TestCase("bad-id", 400)]
    [TestCase("bad-code", 400)]
    [TestCase("missing-round", 404)]
    [TestCase("other-room", 404)]
    [TestCase("reused", 409)]
    [TestCase("deadline", 409)]
    public async Task SubmitHttp_RejectsInvalidRequests(string scenario, int expected)
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var other = CreateClient(app, (await CreateProfileAsync(anonymous, "Other")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var sender = scenario switch { "anonymous" => anonymous, "outsider" => other, _ => guest };
        var code = scenario switch
        {
            "bad-code" => "!",
            "other-room" => (await CreateRoomAsync(other, new { commandId = Guid.NewGuid() })).GetProperty("roomCode").GetString(),
            _ => game.Code
        };
        var round = scenario == "missing-round" ? Guid.NewGuid() : game.RoundId;
        var commandId = scenario switch { "bad-id" => Guid.Empty, "reused" => JoinId, _ => Guid.NewGuid() };
        if (scenario == "deadline")
            clock.Now = StartedAt.AddSeconds(90);
        if (scenario == "expired")
            clock.Now = StartedAt.AddDays(8);
        object body = scenario == "missing-id" ? new { } : new { commandId };
        using var response = await sender.PostAsJsonAsync($"/api/rooms/{code}/rounds/{round}/submit", body);
        response.StatusCode.Should().Be((HttpStatusCode)expected);
        var stored = await new RoundStore(_options).LoadAsync(game.RoundId);
        stored!.GetSubmission(game.GuestId).SubmittedAt.Should().BeNull();
    }

    [Test]
    public async Task SubmitHttp_FinalizesStoredAnswersAndReplaysAfterReview()
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        var (_, token) = await CreateProfileAsync(anonymous, "Guest");
        using var guest = CreateClient(app, token);
        var game = await StartForAnswersAsync(host, guest);
        var path = $"{game.Room}/rounds/{game.RoundId}/submit";
        var edit = game.Answers + "/city";
        using var saved = await guest.PutAsJsonAsync(edit, new { commandId = Guid.NewGuid(), answer = "Čačak" });
        saved.EnsureSuccessStatusCode();
        var body = new { commandId = Guid.NewGuid() };
        var replies = await Task.WhenAll(guest.PostAsJsonAsync(path, body), guest.PostAsJsonAsync(path, body));
        using var first = replies[0].EnsureSuccessStatusCode();
        using var retry = replies[1].EnsureSuccessStatusCode();
        var original = await first.Content.ReadAsStringAsync();
        (await retry.Content.ReadAsStringAsync()).Should().Be(original);
        var ack = JsonSerializer.Deserialize<JsonElement>(original);
        ack.GetProperty("commandId").GetGuid().Should().Be(body.commandId);
        ack.GetProperty("submittedAt").GetDateTimeOffset().Should().Be(StartedAt);
        ack.GetProperty("isFirstSubmission").GetBoolean().Should().BeTrue();
        ack.GetProperty("phase").GetString().Should().Be("answering");
        ack.GetProperty("stateVersion").GetInt32().Should().Be(4);
        using var restarted = CreateApp(clock);
        using var returning = CreateClient(restarted, token);
        var view = await returning.GetFromJsonAsync<JsonElement>(game.Room);
        var round = view.GetProperty("round");
        round.GetProperty("myAnswers")[0].GetProperty("answer").GetString().Should().Be("Čačak");
        round.GetProperty("submittedAt").GetDateTimeOffset().Should().Be(StartedAt);
        round.GetProperty("endsAt").GetDateTimeOffset().Should().Be(StartedAt.AddSeconds(90));
        var other = await host.GetFromJsonAsync<JsonElement>(game.Room);
        other.GetProperty("round").GetProperty("myAnswers").GetArrayLength().Should().Be(0);
        other.GetProperty("round").GetProperty("submittedAt").ValueKind.Should().Be(JsonValueKind.Null);
        other.GetProperty("members").EnumerateArray().Single(m => m.GetProperty("submittedRound").GetBoolean())
            .GetProperty("playerId").GetGuid().Should().Be(game.GuestId);
        using var duplicate = await guest.PostAsJsonAsync(path, new { commandId = Guid.NewGuid() });
        duplicate.StatusCode.Should().Be(HttpStatusCode.Conflict);
        using var late = await guest.PutAsJsonAsync(edit, new { commandId = Guid.NewGuid(), answer = "Oslo" });
        late.StatusCode.Should().Be(HttpStatusCode.Conflict);
        clock.Now = StartedAt.AddSeconds(5);
        using var last = await host.PostAsJsonAsync(path, new { commandId = Guid.NewGuid() });
        var result = await last.Content.ReadFromJsonAsync<JsonElement>();
        result.GetProperty("phase").GetString().Should().Be("reviewing");
        result.GetProperty("isFirstSubmission").GetBoolean().Should().BeFalse();
        result.GetProperty("stateVersion").GetInt32().Should().Be(5);
        var review = await guest.GetFromJsonAsync<JsonElement>(game.Room);
        review.GetProperty("round").GetProperty("reviewEndsAt").GetDateTimeOffset().Should().Be(clock.Now.AddSeconds(15));
        clock.Now = StartedAt.AddSeconds(91);
        using var replay = await returning.PostAsJsonAsync(path, body);
        (await replay.Content.ReadAsStringAsync()).Should().Be(original);
    }

    [Test]
    public async Task SubmitHttp_ConcurrentSaveIsEitherIncludedOrRejected()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var save = guest.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Niš" });
        var submit = guest.PostAsJsonAsync($"{game.Room}/rounds/{game.RoundId}/submit", new { commandId = Guid.NewGuid() });
        await Task.WhenAll(save, submit);
        using var edit = await save;
        using var final = await submit;
        final.StatusCode.Should().Be(HttpStatusCode.OK);
        edit.StatusCode.Should().BeOneOf(HttpStatusCode.OK, HttpStatusCode.Conflict);
        var stored = (await new RoundStore(_options).LoadAsync(game.RoundId))!.GetSubmission(game.GuestId);
        stored.SubmittedAt.Should().Be(StartedAt);
        if (edit.IsSuccessStatusCode)
            stored.Answers.Should().ContainSingle().Which.Text.Should().Be("Niš");
        else
            stored.Answers.Should().BeEmpty();
    }

    [Test]
    public async Task SubmitHttp_ConcurrentSubmissionsStartOneReview()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var path = $"{game.Room}/rounds/{game.RoundId}/submit";
        var responses = await Task.WhenAll(host.PostAsJsonAsync(path, new { commandId = Guid.NewGuid() }),
            guest.PostAsJsonAsync(path, new { commandId = Guid.NewGuid() }));
        using var first = responses[0].EnsureSuccessStatusCode();
        using var second = responses[1].EnsureSuccessStatusCode();
        var snapshot = await host.GetFromJsonAsync<JsonElement>(game.Room);
        snapshot.GetProperty("phase").GetString().Should().Be("reviewing");
        snapshot.GetProperty("stateVersion").GetInt32().Should().Be(5);
        await using var db = new CategoriesDbContext(_options);
        (await db.Database.SqlQuery<int>($"""
            SELECT count(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'RoundReviewStarted' AND payload->>'roundId' = {game.RoundId.ToString()}
            """).SingleAsync()).Should().Be(1);
    }
}
