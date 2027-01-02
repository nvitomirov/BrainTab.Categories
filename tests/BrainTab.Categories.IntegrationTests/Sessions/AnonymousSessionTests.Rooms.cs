using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Games;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    private static readonly Guid CreateId = Guid.NewGuid();
    private static readonly Guid JoinId = Guid.NewGuid();
    private static readonly Guid StartId = Guid.NewGuid();
    private static readonly Guid EditId = Guid.NewGuid();
    private static readonly Guid RetryId = Guid.NewGuid();

    [Test]
    public async Task Room_PronounceableCodeOptInAndLegacyClients()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Ana")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Marko")).Token);
        using var legacy = CreateClient(app, (await CreateProfileAsync(anonymous, "Iva")).Token);
        var request = new { commandId = Guid.NewGuid(), pronounceableCode = true };
        var created = await CreateRoomAsync(host, request);
        var code = created.GetProperty("roomCode").GetString()!;
        code.Should().MatchRegex("^(?:[BCDFGJKLMNPRSTVZ][AEIOU]){5}$");
        created.GetProperty("invitationPath").GetString().Should().Be($"/join/{code}");
        (await CreateRoomAsync(host, request)).GetProperty("roomCode").GetString().Should().Be(code);
        var joined = await JoinRoomAsync(guest, code.ToLowerInvariant(), Guid.NewGuid());
        joined.GetProperty("roomCode").GetString().Should().Be(code);
        (await guest.GetFromJsonAsync<JsonElement>($"/api/rooms/{code.ToLowerInvariant()}"))
            .GetProperty("roomCode").GetString().Should().Be(code);
        var legacyRoom = await CreateRoomAsync(legacy, new { commandId = Guid.NewGuid() });
        legacyRoom.GetProperty("roomCode").GetString().Should().MatchRegex("^[A-Z0-9]{6}$");
        using var changed = await host.PostAsJsonAsync("/api/rooms",
            new { commandId = request.commandId });
        changed.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    [Test]
    public async Task Room_PronounceableCollisionRetriesAndPreservesOldRoom()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        var existing = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), pronounceableCode = true });
        var existingCode = existing.GetProperty("roomCode").GetString()!;
        var (participant, _) = await CreateProfileAsync(anonymous, "Guest");
        await using var db = new CategoriesDbContext(_options);
        // First allocation collides; the actual unique index rejects it, then the next candidate succeeds.
        var nextCode = existingCode == "ZEPAKOTIVA" ? "MAKATOVILA" : "ZEPAKOTIVA";
        var candidates = new Queue<string>([existingCode, nextCode]);
        var store = new BrainTab.Categories.Infrastructure.Persistence.Rooms.RoomStore(db,
            new BrainTab.Categories.Infrastructure.Persistence.Commands.CommandExecutor(db),
            new GameStore(db), TimeProvider.System, codeGenerator: pronounceable =>
            {
                pronounceable.Should().BeTrue();
                return candidates.Dequeue();
            });
        var result = await store.CreateAsync(participant,
            new BrainTab.Categories.Domain.Rooms.RoomSelection(pronounceableCode: true), Guid.NewGuid(), default);
        result.Code.Should().Be(nextCode);
        candidates.Should().BeEmpty();
        (await store.LoadRoomAsync(existing.GetProperty("roomId").GetGuid()))!.Value.Room.Code.Should().Be(existingCode);
    }

    [Test]
    public async Task GameLanguage_EnglishDefaultsAndCommandIdentity()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Ana")).Token);
        var commandId = Guid.NewGuid();
        var created = await CreateRoomAsync(host, new { commandId, configuration = new { gameLanguage = "en" } });
        var settings = created.GetProperty("configuration");
        settings.GetProperty("columns").EnumerateArray().Select(c => c.GetProperty("name").GetString())
            .Should().Equal("City", "Country", "Mountain", "Animal", "Plant", "Object", "Name");
        settings.GetProperty("gameLanguage").GetString().Should().Be("en");
        using var conflict = await host.PostAsJsonAsync("/api/rooms",
            new { commandId, configuration = new { gameLanguage = "sr-Latn" } });
        conflict.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    [Test]
    public async Task GameLanguage_MembersSeeTheSameLobbyAcrossApiRestarts()
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var profileClient = CreateClient(app);
        var (_, hostToken) = await CreateProfileAsync(profileClient, "Ana");
        var (_, guestToken) = await CreateProfileAsync(profileClient, "Marko");
        using var host = CreateClient(app, hostToken);
        using var guest = CreateClient(app, guestToken);
        var created = await CreateRoomAsync(host, new
        {
            commandId = Guid.NewGuid(),
            configuration = new { playerCapacity = 2, roundDurationSeconds = 45, gameLanguage = "en",
                columns = new[] { new { id = "river", name = "Reka" }, new { id = "city", name = "Grad" },
                    new { id = "custom-city", name = "City" } } }
        });
        var code = created.GetProperty("roomCode").GetString()!;
        code.Should().MatchRegex("^[A-Z0-9]{6}$");
        created.GetProperty("invitationPath").GetString().Should().Be($"/join/{code}");
        created.GetProperty("members").GetArrayLength().Should().Be(1);
        created.GetProperty("stateVersion").GetInt32().Should().Be(1);
        var joined = await JoinRoomAsync(guest, code.ToLowerInvariant(), JoinId);
        using var restarted = CreateApp(clock);
        using var returningHost = CreateClient(restarted, hostToken);
        var room = await returningHost.GetFromJsonAsync<JsonElement>($"/api/rooms/{code.ToLowerInvariant()}?phase=results");
        room.GetProperty("mock").GetBoolean().Should().BeFalse();
        room.GetProperty("phase").GetString().Should().Be("lobby");
        room.GetProperty("stateVersion").GetInt32().Should().Be(2);
        var settings = room.GetProperty("configuration");
        settings.GetProperty("playerCapacity").GetInt32().Should().Be(2);
        settings.GetProperty("roundDurationSeconds").GetInt32().Should().Be(45);
        settings.GetProperty("reviewDurationSeconds").GetInt32().Should().Be(15);
        settings.GetProperty("columns").EnumerateArray().Select(c => c.GetProperty("name").GetString())
            .Should().Equal("Reka", "City", "City");
        settings.GetProperty("gameLanguage").GetString().Should().Be("en");
        settings.GetRawText().Should().Be(joined.GetProperty("configuration").GetRawText());
        settings.GetRawText().Should().Be(created.GetProperty("configuration").GetRawText());
        var members = room.GetProperty("members");
        members.GetRawText().Should().Be(joined.GetProperty("members").GetRawText());
        members.EnumerateArray().Select(m => m.GetProperty("nickname").GetString()).Should().Equal("Ana", "Marko");
        room.GetProperty("hostPlayerId").GetGuid().Should().Be(members[0].GetProperty("playerId").GetGuid());
        room.GetProperty("currentPlayerId").GetGuid().Should().Be(room.GetProperty("hostPlayerId").GetGuid());
        joined.GetProperty("currentPlayerId").GetGuid().Should().Be(members[1].GetProperty("playerId").GetGuid());
    }

    [Test]
    public async Task GameLanguage_DefaultsAndOptionalAvatarArePreserved()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var profile = await anonymous.PostAsJsonAsync("/api/profile", new { nickname = "Ana", avatar = "koala" });
        using var host = CreateClient(app, ReadSessionCookie(profile).Value.Value);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var settings = room.GetProperty("configuration");
        settings.GetProperty("gameLanguage").GetString().Should().Be("sr-Latn");
        settings.GetProperty("playerCapacity").GetInt32().Should().Be(4);
        settings.GetProperty("roundDurationSeconds").GetInt32().Should().Be(90);
        settings.GetProperty("columns").GetArrayLength().Should().Be(7);
        room.GetProperty("phase").GetString().Should().Be("lobby");
        room.GetProperty("round").ValueKind.Should().Be(JsonValueKind.Null);
        room.GetProperty("members")[0].GetProperty("avatar").GetString().Should().Be("koala");
    }

    [TestCase("POST", "/api/rooms")]
    [TestCase("POST", "/api/rooms/ABC123/join")]
    [TestCase("GET", "/api/rooms/ABC123")]
    public async Task Room_RequiresValidSession(string method, string path)
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        anonymous.DefaultRequestHeaders.Add("X-Mock-Player", "host");
        using var request = new HttpRequestMessage(new HttpMethod(method), path);
        if (method == "POST")
            request.Content = JsonContent.Create(new { commandId = Guid.NewGuid() });
        using var response = await anonymous.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [TestCase("bad", HttpStatusCode.BadRequest)]
    [TestCase("A-B123", HttpStatusCode.BadRequest)]
    [TestCase("ZZ9999", HttpStatusCode.NotFound)]
    public async Task Room_InvalidOrMissingCodesAreRejected(string code, HttpStatusCode status)
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var client = CreateClient(app, (await CreateProfileAsync(anonymous, "Ana")).Token);
        using var read = await client.GetAsync($"/api/rooms/{code}");
        using var join = await client.PostAsJsonAsync($"/api/rooms/{code}/join", new { commandId = Guid.NewGuid() });
        read.StatusCode.Should().Be(status);
        join.StatusCode.Should().Be(status);
    }

    [TestCase("""{"gameLanguage":"fr"}""", "Choose a supported game language.")]
    [TestCase("""{"gameLanguage":""}""", "Choose a supported game language.")]
    [TestCase("""{"playerCapacity":1}""")]
    [TestCase("""{"playerCapacity":9}""")]
    [TestCase("""{"roundDurationSeconds":29}""")]
    [TestCase("""{"roundDurationSeconds":301}""")]
    [TestCase("""{"columns":[]}""")]
    [TestCase("""{"columns":[null]}""")]
    [TestCase("""{"columns":[{"id":"a","name":"A"},{"id":"a","name":"B"}]}""")]
    public async Task Create_RejectsInvalidSettings(string settings,
        string expectedError = "Check the room capacity, round duration and selected columns.")
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var client = CreateClient(app, (await CreateProfileAsync(anonymous, "Ana")).Token);
        using var response = await client.PostAsJsonAsync("/api/rooms", new { commandId = Guid.NewGuid(), configuration = JsonSerializer.Deserialize<JsonElement>(settings) });
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var error = await response.Content.ReadFromJsonAsync<JsonElement>();
        error.GetProperty("error").GetString().Should().Be(expectedError);
    }

    [Test]
    public async Task Join_OnlyOneConcurrentPlayerGetsTheLastSeatAndOneEventIsRecorded()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var first = CreateClient(app, (await CreateProfileAsync(anonymous, "Ana")).Token);
        using var second = CreateClient(app, (await CreateProfileAsync(anonymous, "Ana")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(), configuration = new { playerCapacity = 2 } });
        var code = room.GetProperty("roomCode").GetString();
        var path = $"/api/rooms/{code}";
        using var forbidden = await first.GetAsync(path);
        forbidden.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        var attempts = await Task.WhenAll(first.PostAsJsonAsync(path + "/join", new { commandId = Guid.NewGuid() }), second.PostAsJsonAsync(path + "/join", new { commandId = Guid.NewGuid() }));
        using var firstResponse = attempts[0];
        using var secondResponse = attempts[1];
        attempts.Select(r => r.StatusCode).Should().BeEquivalentTo([HttpStatusCode.OK, HttpStatusCode.Conflict]);
        var rejected = attempts.Single(r => r.StatusCode == HttpStatusCode.Conflict);
        (await rejected.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()
            .Should().Be("ROOM_FULL");
        var winner = firstResponse.IsSuccessStatusCode ? first : second;
        var retry = await JoinRoomAsync(winner, code!, Guid.NewGuid());
        retry.GetProperty("stateVersion").GetInt32().Should().Be(2);
        retry.GetProperty("members").GetArrayLength().Should().Be(2);
        await using var database = new CategoriesDbContext(_options);
        var id = room.GetProperty("roomId").GetString();
        var events = await database.Database.SqlQuery<string>($"""
            SELECT payload::text AS "Value" FROM outbox_messages
            WHERE event_type = 'PlayerJoined' AND payload->>'roomId' = {id}
            """).ToListAsync();
        var payload = JsonSerializer.Deserialize<JsonElement>(events.Should().ContainSingle().Which);
        payload.GetProperty("roomVersion").GetInt32().Should().Be(2);
        payload.GetProperty("memberId").GetGuid().Should().Be(retry.GetProperty("currentPlayerId").GetGuid());
    }

    [Test]
    public async Task Commands_ReplayOriginalResponseAndRejectReusedIdWithDifferentInput()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Ana")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var third = CreateClient(app, (await CreateProfileAsync(anonymous, "Third")).Token);
        var command = new { commandId = CreateId };
        var creations = await Task.WhenAll(CreateRoomAsync(host, command), CreateRoomAsync(host, command));
        var room = creations[0];
        creations[1].GetRawText().Should().Be(room.GetRawText());
        var code = room.GetProperty("roomCode").GetString()!;
        var joins = await Task.WhenAll(JoinRoomAsync(guest, code, JoinId), JoinRoomAsync(guest, code, JoinId));
        joins[1].GetRawText().Should().Be(joins[0].GetRawText());
        await JoinRoomAsync(third, code, JoinId);
        (await JoinRoomAsync(guest, code, JoinId)).GetRawText().Should().Be(joins[0].GetRawText());
        (await CreateRoomAsync(host, command)).GetRawText().Should().Be(room.GetRawText());
        using var blocked = await guest.PostAsJsonAsync("/api/rooms", command);
        blocked.StatusCode.Should().Be(HttpStatusCode.Conflict);
        using var independent = CreateClient(app, (await CreateProfileAsync(anonymous, "Other")).Token);
        (await CreateRoomAsync(independent, command)).GetProperty("roomId").GetGuid().Should().NotBe(room.GetProperty("roomId").GetGuid());
        using var conflict = await host.PostAsJsonAsync("/api/rooms", new { commandId = CreateId, configuration = new { playerCapacity = 3 } });
        conflict.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    [Test]
    public async Task Join_RollsBackFailedOutboxWriteAndAllowsRetryInTheSameScope()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        var (guestId, _) = await CreateProfileAsync(anonymous, "Guest");
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        await using var database = new CategoriesDbContext(_options);
        var store = RoomStoreFactory.Create(database);
        await database.Database.ExecuteSqlRawAsync("""
            ALTER TABLE outbox_messages ADD CONSTRAINT reject_join_test
            CHECK (event_type <> 'PlayerJoined') NOT VALID
            """);
        try
        {
            Func<Task> join = () => store.JoinAsync(guestId, code, RetryId, default);
            (await join.Should().ThrowAsync<DbUpdateException>()).Which.InnerException
                .Should().BeOfType<Npgsql.PostgresException>().Which.ConstraintName.Should().Be("reject_join_test");
        }
        finally
        {
            await database.Database.ExecuteSqlRawAsync("ALTER TABLE outbox_messages DROP CONSTRAINT reject_join_test");
        }

        var saved = await store.LoadRoomAsync(room.GetProperty("roomId").GetGuid());
        saved!.Value.Version.Should().Be(1);
        saved.Value.Room.Members.Should().ContainSingle();
        var retry = await store.JoinAsync(guestId, code, RetryId, default);
        retry.Version.Should().Be(2);
        retry.Members.Should().HaveCount(2);
    }

    [Test]
    public async Task Join_AtMaximumRoomVersionAllowsRetriesAndRejectsNewMembers()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var third = CreateClient(app, (await CreateProfileAsync(anonymous, "Third")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        var roomId = room.GetProperty("roomId").GetGuid();
        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlAsync($"UPDATE rooms SET version = {int.MaxValue - 1} WHERE id = {roomId}");

        var joined = await JoinRoomAsync(guest, code, JoinId);
        joined.GetProperty("stateVersion").GetInt32().Should().Be(int.MaxValue);
        (await JoinRoomAsync(guest, code, JoinId)).GetRawText().Should().Be(joined.GetRawText());
        (await JoinRoomAsync(guest, code, Guid.NewGuid())).GetRawText().Should().Be(joined.GetRawText());
        using var response = await third.PostAsJsonAsync($"/api/rooms/{code}/join", new { commandId = Guid.NewGuid() });
        response.StatusCode.Should().Be(HttpStatusCode.Conflict);

        var saved = await RoomStoreFactory.Create(db).LoadRoomAsync(roomId);
        saved!.Value.Version.Should().Be(int.MaxValue);
        saved.Value.Room.Members.Should().HaveCount(2);
        var versions = await db.Database.SqlQuery<int>($"""
            SELECT (payload->>'roomVersion')::integer AS "Value" FROM outbox_messages
            WHERE event_type = 'PlayerJoined' AND payload->>'roomId' = {roomId.ToString()}
            """).ToListAsync();
        versions.Should().Equal(int.MaxValue);
    }

    [Test]
    public async Task Join_AdmitsNewMembersAfterStart()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        using var outsider = CreateClient(app, (await CreateProfileAsync(anonymous, "New")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        await JoinRoomAsync(guest, code, JoinId);
        await using var database = new CategoriesDbContext(_options);
        await new StartGameHandler().HandleAsync(new GameStore(database), room.GetProperty("roomId").GetGuid(),
            room.GetProperty("hostPlayerId").GetGuid(), StartedAt);
        using var response = await outsider.PostAsJsonAsync($"/api/rooms/{code}/join", new { commandId = Guid.NewGuid() });
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        (await JoinRoomAsync(guest, code, Guid.NewGuid())).GetProperty("phase").GetString().Should().Be("answering");
    }

    private static async Task<JsonElement> CreateRoomAsync(HttpClient client, object command)
    {
        using var response = await client.PostAsJsonAsync("/api/rooms", command);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot");
    }

    private static async Task<JsonElement> JoinRoomAsync(HttpClient client, string code, Guid commandId)
    {
        using var response = await client.PostAsJsonAsync($"/api/rooms/{code}/join", new { commandId });
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        result.GetProperty("commandId").GetGuid().Should().Be(commandId);
        return result.GetProperty("snapshot");
    }
}
