using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Application.Rounds.Commands.SaveRoundDraft;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using FluentAssertions;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [TestCase("anonymous", HttpStatusCode.Unauthorized)]
    [TestCase("expired", HttpStatusCode.Unauthorized)]
    [TestCase("guest", HttpStatusCode.Forbidden)]
    [TestCase("outsider", HttpStatusCode.Forbidden)]
    [TestCase("solo", HttpStatusCode.Conflict)]
    [TestCase("invalid-code", HttpStatusCode.BadRequest)]
    [TestCase("invalid-command", HttpStatusCode.BadRequest)]
    [TestCase("missing", HttpStatusCode.NotFound)]
    [TestCase("reused-id", HttpStatusCode.Conflict)]
    public async Task StartHttp_RejectsInvalidRequests(string scenario, HttpStatusCode expected)
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var other = CreateClient(app, (await CreateProfileAsync(anonymous, "Other")).Token);
        var created = await CreateRoomAsync(host, new { commandId = CreateId });
        var code = created.GetProperty("roomCode").GetString()!;
        if (scenario is not ("solo" or "outsider"))
            await JoinRoomAsync(other, code, JoinId);
        if (scenario == "expired")
            clock.Now = StartedAt.AddDays(8);
        var sender = scenario switch
        {
            "anonymous" => anonymous,
            "guest" or "outsider" => other,
            _ => host
        };
        var target = scenario switch { "invalid-code" => "!", "missing" => "000000", _ => code };
        var commandId = scenario switch { "invalid-command" => Guid.Empty, "reused-id" => CreateId, _ => StartId };
        using var response = await sender.PostAsJsonAsync($"/api/rooms/{target}/start", new { commandId });
        response.StatusCode.Should().Be(expected);
        await using var db = new CategoriesDbContext(_options);
        var id = created.GetProperty("roomId").GetGuid();
        (await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM rounds WHERE room_id = {id}")
            .SingleAsync()).Should().Be(0);
    }

    [TestCase(true)]
    [TestCase(false)]
    public async Task StartHttp_ConcurrentCommandsCommitOneRoundAndOneEvent(bool sameId)
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var created = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), configuration = new { roundDurationSeconds = 45 } });
        var code = created.GetProperty("roomCode").GetString()!;
        await JoinRoomAsync(guest, code, JoinId);
        var path = $"/api/rooms/{code.ToLowerInvariant()}/start";
        var responses = await Task.WhenAll(host.PostAsJsonAsync(path, new { commandId = StartId }),
            host.PostAsJsonAsync(path, new { commandId = sameId ? StartId : Guid.NewGuid() }));
        using var first = responses[0];
        using var second = responses[1];
        responses.Select(r => r.StatusCode).Should().BeEquivalentTo(
            [HttpStatusCode.OK, sameId ? HttpStatusCode.OK : HttpStatusCode.Conflict]);
        if (sameId)
            (await first.Content.ReadAsStringAsync()).Should().Be(await second.Content.ReadAsStringAsync());
        var result = await responses.First(r => r.IsSuccessStatusCode).Content.ReadFromJsonAsync<JsonElement>();
        result.GetProperty("mock").GetBoolean().Should().BeFalse();
        var snapshot = result.GetProperty("snapshot");
        snapshot.GetProperty("phase").GetString().Should().Be("answering");
        snapshot.GetProperty("stateVersion").GetInt32().Should().Be(3);
        var round = snapshot.GetProperty("round");
        round.GetProperty("number").GetInt32().Should().Be(1);
        round.GetProperty("startedAt").GetDateTimeOffset().Should().Be(StartedAt);
        round.GetProperty("endsAt").GetDateTimeOffset().Should().Be(StartedAt.AddSeconds(45));
        round.GetProperty("myAnswers").GetArrayLength().Should().Be(0);
        var id = created.GetProperty("roomId").GetGuid();
        await using var db = new CategoriesDbContext(_options);
        var letters = await db.Database.SqlQuery<string>($"SELECT letter FROM rounds WHERE room_id = {id}").ToListAsync();
        letters.Should().Equal(round.GetProperty("letter").GetString()!);
        var events = await db.Database.SqlQuery<int>($"""
            SELECT count(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'GameStarted' AND payload->>'roomId' = {id.ToString()}
            """).SingleAsync();
        events.Should().Be(1);
        using var repeat = await host.PostAsJsonAsync(path, new { commandId = Guid.NewGuid() });
        repeat.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await repeat.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()
            .Should().Be("GAME_STARTED");
    }

    [Test]
    public async Task StartHttp_SharesTimingKeepsDraftsPrivateAndReplaysOriginalSnapshotAfterReview()
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        var (_, token) = await CreateProfileAsync(anonymous, "Guest");
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        var path = $"/api/rooms/{code}";
        await JoinRoomAsync(guest, code, JoinId);
        var command = new { commandId = StartId };
        using var response = await host.PostAsJsonAsync(path + "/start", command);
        response.EnsureSuccessStatusCode();
        var original = await response.Content.ReadFromJsonAsync<JsonElement>();
        var round = original.GetProperty("snapshot").GetProperty("round");
        var id = round.GetProperty("roundId").GetGuid();
        var store = new RoundStore(_options);
        await new SaveRoundDraftHandler(store, clock).HandleAsync(id, room.GetProperty("hostPlayerId").GetGuid(),
            [new("city", "Private City"), new("country", "Hidden Country")]);
        using var restarted = CreateApp(clock);
        using var returningGuest = CreateClient(restarted, token);
        var entry = await returningGuest.GetFromJsonAsync<JsonElement>(path);
        entry.GetProperty("round").GetRawText().Should().Be(round.GetRawText());
        var mine = await host.GetFromJsonAsync<JsonElement>(path);
        mine.GetProperty("round").GetProperty("myAnswers").GetArrayLength().Should().Be(2);
        clock.Now = StartedAt.AddSeconds(90);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        JsonElement review;
        do
        {
            await Task.Delay(100, timeout.Token);
            review = await guest.GetFromJsonAsync<JsonElement>(path, timeout.Token);
        } while (review.GetProperty("phase").GetString() == "answering");
        review.GetProperty("phase").GetString().Should().Be("reviewing");
        review.GetProperty("stateVersion").GetInt32().Should().Be(4);
        var reviewing = review.GetProperty("round");
        reviewing.GetProperty("activeColumnId").GetString().Should().Be("city");
        reviewing.GetProperty("startedAt").GetDateTimeOffset().Should().Be(round.GetProperty("startedAt").GetDateTimeOffset());
        reviewing.GetProperty("endsAt").GetDateTimeOffset().Should().Be(round.GetProperty("endsAt").GetDateTimeOffset());
        var category = reviewing.GetProperty("review");
        category.GetProperty("mock").GetBoolean().Should().BeFalse();
        category.GetProperty("endsAt").GetDateTimeOffset().Should().Be(reviewing.GetProperty("reviewEndsAt").GetDateTimeOffset());
        var author = room.GetProperty("hostPlayerId").GetGuid();
        bool CanVoteOnHostAnswer(JsonElement activeReview) => activeReview.GetProperty("answers").EnumerateArray()
            .Single(answer => answer.GetProperty("authorId").GetGuid() == author).GetProperty("canVote").GetBoolean();
        CanVoteOnHostAnswer(category).Should().BeTrue();
        var own = await host.GetFromJsonAsync<JsonElement>(path);
        CanVoteOnHostAnswer(own.GetProperty("round").GetProperty("review")).Should().BeFalse();
        review.GetRawText().Should().Contain("Private City").And.NotContain("Hidden Country");
        using var replay = await host.PostAsJsonAsync(path + "/start", command);
        (await replay.Content.ReadFromJsonAsync<JsonElement>()).GetRawText().Should().Be(original.GetRawText());
    }

    [Test]
    public async Task Start_RollsBackRoomRoundAndEventWhenSavingTheReceiptFails()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        var (hostId, token) = await CreateProfileAsync(anonymous, "Host");
        using var host = CreateClient(app, token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        var id = room.GetProperty("roomId").GetGuid();
        await JoinRoomAsync(guest, code, JoinId);
        await using var db = new CategoriesDbContext(_options);
        var store = RoomStoreFactory.Create(db);
        Task<RoomView> Start() =>
            store.StartAsync(hostId, code, Guid.Parse("00000000-0000-4000-8000-000000000001"), lobby =>
                new StartGameResult(Round.Start(lobby, StartedAt, "Dž"), lobby.StartGame(lobby.HostMemberId)), default);
        await db.Database.ExecuteSqlRawAsync("""
            ALTER TABLE room_command_receipts ADD CONSTRAINT reject_start_test
            CHECK (command_id <> '00000000-0000-4000-8000-000000000001') NOT VALID
            """);
        try
        {
            Func<Task> start = Start;
            (await start.Should().ThrowAsync<DbUpdateException>()).Which.InnerException
                .Should().BeOfType<Npgsql.PostgresException>().Which.ConstraintName.Should().Be("reject_start_test");
        }
        finally
        {
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE room_command_receipts DROP CONSTRAINT reject_start_test");
        }

        (await store.GetAsync(hostId, code, default)).Version.Should().Be(2);
        (await db.Set<Round>().AnyAsync(round => round.RoomId == id)).Should().BeFalse();
        (await db.Database.SqlQuery<int>($"""
            SELECT count(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'GameStarted' AND payload->>'roomId' = {id.ToString()}
            """).SingleAsync()).Should().Be(0);
        (await Start()).Round!.Letter.Should().Be("Dž");
    }

    [Test]
    public async Task StartHttp_NotifiesSubscribedPlayersWithTheCommittedRoomVersion()
    {
        using var app = CreateApp(new TestClock(DateTimeOffset.UtcNow));
        using var anonymous = CreateClient(app);
        var (_, token) = await CreateProfileAsync(anonymous, "Guest");
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        await JoinRoomAsync(guest, code, JoinId);
        await using var connection = GameConnection(app, token);
        var received = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        connection.On<JsonElement>("GameStarted", value => received.TrySetResult(value));
        await connection.StartAsync();
        await connection.InvokeAsync("Subscribe", code);
        var otherToken = (await CreateProfileAsync(anonymous, "Other")).Token;
        using var otherHost = CreateClient(app, otherToken);
        using var otherGuest = CreateClient(app, (await CreateProfileAsync(anonymous, "Fourth")).Token);
        var otherRoom = await CreateRoomAsync(otherHost, new { commandId = Guid.NewGuid() });
        var otherCode = otherRoom.GetProperty("roomCode").GetString()!;
        await JoinRoomAsync(otherGuest, otherCode, Guid.NewGuid());
        await using var other = GameConnection(app, otherToken);
        var otherReceived = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        other.On<JsonElement>("GameStarted", value => otherReceived.TrySetResult(value));
        await other.StartAsync();
        await other.InvokeAsync("Subscribe", otherCode);
        using var response = await host.PostAsJsonAsync($"/api/rooms/{code}/start", new { commandId = Guid.NewGuid() });
        response.EnsureSuccessStatusCode();
        var notice = await received.Task.WaitAsync(TimeSpan.FromSeconds(12));
        var snapshot = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot");
        notice.GetProperty("eventId").GetGuid().Should().NotBeEmpty();
        notice.GetProperty("roomId").GetGuid().Should().Be(room.GetProperty("roomId").GetGuid());
        notice.GetProperty("roundId").GetGuid().Should().Be(snapshot.GetProperty("round").GetProperty("roundId").GetGuid());
        notice.GetProperty("roomVersion").GetInt32().Should().Be(snapshot.GetProperty("stateVersion").GetInt32());
        using var second = await otherHost.PostAsJsonAsync($"/api/rooms/{otherCode}/start", new { commandId = Guid.NewGuid() });
        second.EnsureSuccessStatusCode();
        var otherNotice = await otherReceived.Task.WaitAsync(TimeSpan.FromSeconds(12));
        otherNotice.GetProperty("roomId").GetGuid().Should().Be(otherRoom.GetProperty("roomId").GetGuid());
    }
}
