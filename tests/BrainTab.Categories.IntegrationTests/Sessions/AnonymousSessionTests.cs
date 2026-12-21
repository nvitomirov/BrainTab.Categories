using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rounds.Commands.ExpireRound;
using BrainTab.Categories.Application.Rounds.Commands.SaveRoundDraft;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Games;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Net.Http.Headers;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    private const string CookieName = "__Host-braintab-session";
    private static readonly DateTimeOffset StartedAt = new(2026, 12, 11, 12, 0, 0, TimeSpan.Zero);
    private PostgreSqlContainer? _postgres;
    private DbContextOptions<CategoriesDbContext> _options = null!;
    private Guid _existingRoomId;

    [OneTimeSetUp]
    public async Task SetUpDatabase()
    {
        _postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await _postgres.StartAsync();
        _options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(_postgres.GetConnectionString()).Options;
        await using var database = new CategoriesDbContext(_options);
        await database.GetService<IMigrator>().MigrateAsync("20261211082935_AddRoundVotes");
        var existingRoom = TestGame.CreateRoom(Guid.NewGuid(), "EXISTING");
        await database.Database.ExecuteSqlAsync($"""
            INSERT INTO rooms(id, code, host_member_id, status, player_capacity, round_duration_ticks, version)
            VALUES ({existingRoom.Id}, 'EXISTING', {existingRoom.HostMemberId}, 'Lobby', 4, 900000000, 1);
            INSERT INTO room_members(id, room_id, participant_id, position)
            VALUES ({existingRoom.HostMemberId}, {existingRoom.Id}, {existingRoom.Members[0].ParticipantId}, 0)
            """);
        _existingRoomId = existingRoom.Id;
        await database.Database.MigrateAsync();
    }

    [OneTimeTearDown]
    public async Task TearDownDatabase()
    {
        if (_postgres is not null)
        {
            await _postgres.DisposeAsync();
        }
    }

    [Test]
    public async Task CreateProfile_IssuesSecureCookieAndStoresOnlyTheHashAfterSchemaUpgrade()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var client = CreateClient(app);
        var nickname = Guid.NewGuid().ToString("N");
        using var response = await client.PostAsJsonAsync("/api/profile", new { nickname = $" {nickname} ", avatar = "fox" });
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var cookie = ReadSessionCookie(response);
        cookie.Name.Value.Should().Be(CookieName);
        cookie.HttpOnly.Should().BeTrue();
        cookie.Secure.Should().BeTrue();
        cookie.SameSite.Should().Be(SameSiteMode.Lax);
        cookie.Path.Value.Should().Be("/");
        cookie.Domain.HasValue.Should().BeFalse();
        cookie.Expires.Should().Be(StartedAt.AddDays(7));
        var profile = await response.Content.ReadFromJsonAsync<JsonElement>();
        var participantId = profile.GetProperty("playerId").GetGuid();
        profile.GetProperty("nickname").GetString().Should().Be(nickname);
        profile.GetProperty("avatar").GetString().Should().Be("fox");

        await using var database = new CategoriesDbContext(_options);
        (await RoomStoreFactory.Create(database).LoadRoomAsync(_existingRoomId)).Should().NotBeNull();
        var sessions = await ReadSessionsAsync(database, participantId);
        var saved = sessions.Should().ContainSingle().Which;
        var token = cookie.Value.Value!;
        var expectedHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
        saved.TokenHash.Should().Be(expectedHash);
        (saved.TokenHash != token).Should().BeTrue();
        saved.ExpiresAt.Should().Be(StartedAt.AddDays(7));
    }

    [Test]
    public async Task CreateProfile_RejectsBlankNicknameWithoutWriting()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var client = CreateClient(app);
        await using var database = new CategoriesDbContext(_options);
        var initialProfiles = await database.Database.SqlQuery<int>($"SELECT count(*)::int FROM participants").ToListAsync();
        var initialSessions = await database.Database.SqlQuery<int>($"SELECT count(*)::int FROM participant_sessions").ToListAsync();

        using var response = await client.PostAsJsonAsync("/api/profile", new { nickname = " " });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        response.Headers.Contains("Set-Cookie").Should().BeFalse();
        (await database.Database.SqlQuery<int>($"SELECT count(*)::int FROM participants").ToListAsync()).Should().Equal(initialProfiles);
        (await database.Database.SqlQuery<int>($"SELECT count(*)::int FROM participant_sessions").ToListAsync()).Should().Equal(initialSessions);
    }

    [Test]
    public async Task Profile_UsesTheSameIdentityAcrossHostsAndRejectsInvalidOrExpiredCookies()
    {
        using var firstApp = CreateApp(new TestClock(StartedAt));
        using var firstClient = CreateClient(firstApp);
        var (participantId, token) = await CreateProfileAsync(firstClient, "Ana");

        var clock = new TestClock(StartedAt.AddDays(1));
        using var secondApp = CreateApp(clock);
        using var authenticated = CreateClient(secondApp, token);
        var profile = await authenticated.GetFromJsonAsync<JsonElement>("/api/profile");
        profile.GetProperty("playerId").GetGuid().Should().Be(participantId);
        using var repeated = await authenticated.PostAsJsonAsync("/api/profile", new { nickname = "Another nickname" });
        repeated.StatusCode.Should().Be(HttpStatusCode.OK);
        repeated.Headers.Contains("Set-Cookie").Should().BeFalse();
        var sameProfile = await repeated.Content.ReadFromJsonAsync<JsonElement>();
        sameProfile.GetProperty("playerId").GetGuid().Should().Be(participantId);
        sameProfile.GetProperty("nickname").GetString().Should().Be("Ana");

        using var anonymous = CreateClient(secondApp);
        using var missing = await anonymous.GetAsync("/api/profile");
        missing.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        var alteredToken = (token[0] == 'A' ? "B" : "A") + token[1..];
        using var tampered = CreateClient(secondApp, alteredToken);
        using var invalid = await tampered.GetAsync("/api/profile");
        invalid.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        clock.Now = StartedAt.AddDays(7);
        using var expired = await authenticated.GetAsync("/api/profile");
        expired.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        await using var database = new CategoriesDbContext(_options);
        (await ReadSessionsAsync(database, participantId)).Should().ContainSingle();
    }

    [Test]
    public async Task Renew_ExtendsTheSameSessionWithoutShorteningOrRevivingIt()
    {
        using var firstApp = CreateApp(new TestClock(StartedAt));
        using var firstClient = CreateClient(firstApp);
        var (participantId, token) = await CreateProfileAsync(firstClient, "Marko");
        var clock = new TestClock(StartedAt.AddDays(2));
        using var newerApp = CreateApp(clock);
        using var newerClient = CreateClient(newerApp, token);
        using var olderApp = CreateApp(new TestClock(StartedAt.AddDays(1)));
        using var olderClient = CreateClient(olderApp, token);

        var newer = newerClient.PostAsync("/api/session/renew", null);
        var older = olderClient.PostAsync("/api/session/renew", null);
        await Task.WhenAll(newer, older);
        using var renewed = await newer;
        using var concurrent = await older;
        renewed.StatusCode.Should().Be(HttpStatusCode.OK);
        concurrent.StatusCode.Should().Be(HttpStatusCode.OK);
        var cookie = ReadSessionCookie(renewed);
        (cookie.Value.Value == token).Should().BeTrue();
        cookie.Expires.Should().Be(StartedAt.AddDays(9));
        var body = await renewed.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("participant").GetProperty("playerId").GetGuid().Should().Be(participantId);
        body.GetProperty("expiresAt").GetDateTimeOffset().Should().Be(StartedAt.AddDays(9));
        using var laterStaleRenewal = await olderClient.PostAsync("/api/session/renew", null);
        ReadSessionCookie(laterStaleRenewal).Expires.Should().Be(StartedAt.AddDays(9));

        clock.Now = StartedAt.AddDays(9);
        using var expired = await newerClient.PostAsync("/api/session/renew", null);
        expired.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        expired.Headers.Contains("Set-Cookie").Should().BeFalse();
        await using var database = new CategoriesDbContext(_options);
        (await ReadSessionsAsync(database, participantId)).Should().ContainSingle()
            .Which.ExpiresAt.Should().Be(StartedAt.AddDays(9));
    }

    [Test]
    public async Task Review_UsesRealSessionCookiesToReadAndVote()
    {
        var clock = new TestClock(StartedAt);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        var (hostId, _) = await CreateProfileAsync(anonymous, "Host");
        var (guestId, guestToken) = await CreateProfileAsync(anonymous, "Guest");
        var (_, outsiderToken) = await CreateProfileAsync(anonymous, "Outsider");
        var room = Room.Create(hostId, "SESSION", TestGame.Configuration(columns: [new("city", "City")]));
        room.Join(guestId);
        await using var database = new CategoriesDbContext(_options);
        await RoomStoreFactory.Create(database).AddRoomAsync(room);
        var game = await new StartGameHandler().HandleAsync(new GameStore(database), room.Id, room.HostMemberId, StartedAt);
        var round = game.FirstRound;
        var rounds = new RoundStore(_options);
        await new SaveRoundDraftHandler(rounds, clock)
            .HandleAsync(round.Id, room.HostMemberId, [new("city", "Niš")]);
        clock.Now = round.EndsAt;
        await new ExpireRoundHandler(rounds, clock).HandleAsync(round.Id);
        var route = $"/api/rooms/{room.Code}/rounds/{round.Id}/reviews";

        using var outsider = CreateClient(app, outsiderToken);
        using var forbidden = await outsider.GetAsync($"{route}/current");
        forbidden.StatusCode.Should().Be(HttpStatusCode.NotFound);
        using var guest = CreateClient(app, guestToken);
        var review = await guest.GetFromJsonAsync<JsonElement>($"{route}/current");
        var answerId = review.GetProperty("answers").EnumerateArray().Single(answer => answer.GetProperty("canVote").GetBoolean()).GetProperty("answerId").GetGuid();
        using var vote = await guest.PostAsJsonAsync($"{route}/{answerId}/votes", new { commandId = Guid.NewGuid(), accepted = true, columnId = "city" });
        vote.StatusCode.Should().Be(HttpStatusCode.OK);
        var saved = await rounds.LoadAsync(round.Id);
        saved!.Votes.Should().ContainSingle().Which.VoterId.Should().Be(room.Members[1].Id);

        clock.Now = StartedAt.AddDays(7);
        using var expired = await guest.GetAsync($"{route}/current");
        expired.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    private WebApplicationFactory<Program> CreateApp(TestClock clock)
        => new SessionApp(_postgres!.GetConnectionString(), clock);

    private static HttpClient CreateClient(WebApplicationFactory<Program> app, string? token = null)
    {
        var client = app.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"),
            HandleCookies = false
        });
        if (token is not null)
        {
            client.DefaultRequestHeaders.Add("Cookie", $"{CookieName}={token}");
        }

        return client;
    }

    private static async Task<(Guid ParticipantId, string Token)> CreateProfileAsync(HttpClient client, string nickname)
    {
        using var response = await client.PostAsJsonAsync("/api/profile", new { nickname });
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var cookie = ReadSessionCookie(response);
        var profile = await response.Content.ReadFromJsonAsync<JsonElement>();
        return (profile.GetProperty("playerId").GetGuid(), cookie.Value.Value!);
    }

    private static SetCookieHeaderValue ReadSessionCookie(HttpResponseMessage response)
    {
        response.Headers.TryGetValues("Set-Cookie", out var headers).Should().BeTrue("profile creation and renewal issue a cookie");
        return SetCookieHeaderValue.Parse(headers!.Single());
    }

    private static Task<List<SavedSession>> ReadSessionsAsync(CategoriesDbContext database, Guid participantId)
        => database.Database.SqlQuery<SavedSession>($"""
            SELECT token_hash AS "TokenHash", expires_at AS "ExpiresAt"
            FROM participant_sessions WHERE participant_id = {participantId}
            """).ToListAsync();

    private sealed record SavedSession(string TokenHash, DateTimeOffset ExpiresAt);

    private sealed class TestClock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class SessionApp(string connectionString, TestClock clock) : WebApplicationFactory<Program>
    {
        protected override IHost CreateHost(IHostBuilder builder)
        {
            builder.ConfigureHostConfiguration(configuration => configuration.AddInMemoryCollection(
                new Dictionary<string, string?> { ["BRAINTAB_POSTGRESQL"] = connectionString }));
            return base.CreateHost(builder);
        }

        protected override void ConfigureWebHost(IWebHostBuilder builder)
            => builder.ConfigureServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(clock);
            });
    }
}
