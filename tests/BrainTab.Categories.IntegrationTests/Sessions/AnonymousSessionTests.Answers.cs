using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Application.Rounds.Commands.SubmitRoundAnswers;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    private sealed record Game(string Code, Guid RoundId, Guid GuestId)
    {
        public string Room => $"/api/rooms/{Code}";
        public string Answers => $"{Room}/rounds/{RoundId}/answers";
    }

    private static async Task<Game> StartForAnswersAsync(HttpClient host, HttpClient guest)
    {
        var created = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = created.GetProperty("roomCode").GetString()!;
        var joined = await JoinRoomAsync(guest, code, JoinId);
        using var start = await host.PostAsJsonAsync($"/api/rooms/{code}/start", new { commandId = Guid.NewGuid() });
        start.EnsureSuccessStatusCode();
        var result = await start.Content.ReadFromJsonAsync<JsonElement>();
        return new Game(code, result.GetProperty("snapshot").GetProperty("round").GetProperty("roundId").GetGuid(),
            joined.GetProperty("currentPlayerId").GetGuid());
    }

    [TestCase("anonymous", 401)]
    [TestCase("expired", 401)]
    [TestCase("outsider", 403)]
    [TestCase("other-room", 404)]
    [TestCase("unknown-round", 404)]
    [TestCase("invalid-code", 400)]
    [TestCase("invalid-id", 400)]
    [TestCase("unknown-column", 400)]
    [TestCase("null", 400)]
    [TestCase("nul-char", 400)]
    [TestCase("invalid-command", 400)]
    [TestCase("reused-command", 409)]
    [TestCase("deadline", 409)]
    [TestCase("submitted", 409)]
    public async Task SaveAnswer_RejectsInvalidEdits(string scenario, int status)
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var outsider = CreateClient(app, (await CreateProfileAsync(anonymous, "Other")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var store = new RoundStore(_options);
        if (scenario == "submitted")
            await new SubmitRoundAnswersHandler(store, clock).HandleAsync(game.RoundId, game.GuestId, []);
        if (scenario == "expired")
            clock.Now = StartedAt.AddDays(8);
        if (scenario == "deadline")
            clock.Now = StartedAt.AddSeconds(90);
        var client = scenario switch { "anonymous" => anonymous, "outsider" => outsider, _ => guest };
        var code = scenario switch
        {
            "invalid-code" => "!",
            "other-room" => (await CreateRoomAsync(outsider, new { commandId = Guid.NewGuid() })).GetProperty("roomCode").GetString(),
            _ => game.Code
        };
        var round = scenario switch { "invalid-id" => Guid.Empty, "unknown-round" => Guid.NewGuid(), _ => game.RoundId };
        var column = scenario == "unknown-column" ? "missing" : "city";
        var answer = scenario switch { "null" => null, "nul-char" => "a\0b", _ => "Atina" };
        var commandId = scenario switch { "invalid-command" => Guid.Empty, "reused-command" => JoinId, _ => EditId };
        using var result = await client.PutAsJsonAsync($"/api/rooms/{code}/rounds/{round}/answers/{column}",
            new { commandId, answer });
        result.StatusCode.Should().Be((HttpStatusCode)status);
        (await store.LoadAsync(game.RoundId))!.GetSubmission(game.GuestId).Answers.Should().BeEmpty();
    }

    [Test]
    public async Task SaveAnswer_RetriesReplayOriginalReceiptWithoutOverwritingNewerPrivateEdits()
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        var (_, token) = await CreateProfileAsync(anonymous, "Guest");
        using var guest = CreateClient(app, token);
        var game = await StartForAnswersAsync(host, guest);
        var path = game.Answers + "/city";
        var body = new { commandId = EditId, answer = "  Čačak " };
        using var first = await guest.PutAsJsonAsync(path.ToLowerInvariant(), body);
        first.EnsureSuccessStatusCode();
        var result = await first.Content.ReadFromJsonAsync<JsonElement>();
        result.GetProperty("mock").GetBoolean().Should().BeFalse();
        result.GetProperty("savedAt").GetDateTimeOffset().Should().Be(StartedAt);
        result.GetProperty("playerId").GetGuid().Should().Be(game.GuestId);
        result.GetProperty("roomCode").GetString().Should().Be(game.Code);
        result.GetProperty("stateVersion").GetInt32().Should().Be(3);
        result.GetProperty("answer").GetString().Should().Be(body.answer);
        clock.Now = StartedAt.AddSeconds(1);
        using var newer = await guest.PutAsJsonAsync(path, new { commandId = Guid.NewGuid(), answer = "Niš" });
        newer.EnsureSuccessStatusCode();
        using var conflict = await guest.PutAsJsonAsync(path, new { commandId = EditId, answer = "Oslo" });
        conflict.StatusCode.Should().Be(HttpStatusCode.Conflict);
        using var separate = await host.PutAsJsonAsync(path, new { commandId = EditId, answer = "Rim" });
        separate.EnsureSuccessStatusCode();
        using var restarted = CreateApp(clock);
        using var returning = CreateClient(restarted, token);
        using var replay = await returning.PutAsJsonAsync(path, body);
        (await replay.Content.ReadAsStringAsync()).Should().Be(await first.Content.ReadAsStringAsync());
        var view = await returning.GetFromJsonAsync<JsonElement>(game.Room);
        var mine = view.GetProperty("round").GetProperty("myAnswers").EnumerateArray().Single();
        mine.GetProperty("answer").GetString().Should().Be("Niš");
        var other = await host.GetFromJsonAsync<JsonElement>(game.Room);
        other.GetProperty("round").GetProperty("myAnswers")[0].GetProperty("answer").GetString().Should().Be("Rim");
        clock.Now = StartedAt.AddSeconds(90);
        using var late = await returning.PutAsJsonAsync(path, body);
        (await late.Content.ReadAsStringAsync()).Should().Be(await first.Content.ReadAsStringAsync());
    }

    [Test]
    public async Task SaveAnswer_ConcurrentColumnsSurviveClearingOneCell()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var responses = await Task.WhenAll(
            guest.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Niš" }),
            guest.PutAsJsonAsync(game.Answers + "/country", new { commandId = Guid.NewGuid(), answer = "Nemačka" }));
        using var city = responses[0].EnsureSuccessStatusCode();
        using var country = responses[1].EnsureSuccessStatusCode();
        var store = new RoundStore(_options);
        var saved = (await store.LoadAsync(game.RoundId))!.GetSubmission(game.GuestId);
        saved.Answers.Select(a => a.Text).Should().BeEquivalentTo(new[] { "Niš", "Nemačka" });
        using var cleared = await guest.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "" });
        cleared.EnsureSuccessStatusCode();
        var remaining = (await store.LoadAsync(game.RoundId))!.GetSubmission(game.GuestId);
        remaining.Answers.Should().ContainSingle().Which.Text.Should().Be("Nemačka");
    }
}
