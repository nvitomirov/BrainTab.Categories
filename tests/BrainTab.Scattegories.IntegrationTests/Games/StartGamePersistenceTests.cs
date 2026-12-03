using BrainTab.Scattegories.Application.Exceptions;
using BrainTab.Scattegories.Application.Games.Commands.StartGame;
using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;
using BrainTab.Scattegories.Infrastructure.Persistence;
using BrainTab.Scattegories.Infrastructure.Persistence.Games;
using BrainTab.Scattegories.Infrastructure.Persistence.Rooms;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Scattegories.IntegrationTests.Games;

public class StartGamePersistenceTests
{
    private static readonly DateTimeOffset StartedAt = new(2026, 12, 3, 12, 0, 0, TimeSpan.Zero);

    private PostgreSqlContainer? _postgres;
    private DbContextOptions<ScattegoriesDbContext> _options = null!;

    [OneTimeSetUp]
    public async Task SetUpDatabase()
    {
        _postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await _postgres.StartAsync();
        _options = new DbContextOptionsBuilder<ScattegoriesDbContext>()
            .UseNpgsql(_postgres.GetConnectionString())
            .Options;

        await using var db = new ScattegoriesDbContext(_options);
        await db.Database.MigrateAsync();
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
    public async Task HandleAsync_PersistsTheStartedRoomAndItsFirstRound()
    {
        var room = await SaveLobbyAsync();

        var result = await StartAsync(room);

        await using var verificationDb = new ScattegoriesDbContext(_options);
        var saved = await new RoomStore(verificationDb).LoadRoomAsync(room.Id);
        saved.Should().NotBeNull();
        saved!.Value.Room.Status.Should().Be(RoomStatus.InGame);
        saved.Value.Room.HostMemberId.Should().Be(room.HostMemberId);
        saved.Value.Room.Members.Select(member => member.Id)
            .Should().Equal(room.Members.Select(member => member.Id));
        saved.Value.Room.Configuration.Columns.Should().Equal(room.Configuration.Columns);
        saved.Value.Room.PlayerJoinedEvents.Should().BeEmpty();
        saved.Value.Version.Should().Be(2);

        var rounds = await ReadRoundsAsync(verificationDb, room.Id);
        var firstRound = rounds.Should().ContainSingle().Which;
        firstRound.Id.Should().Be(result.FirstRound.Id);
        firstRound.Number.Should().Be(1);
        firstRound.StartedAt.Should().Be(StartedAt);
        firstRound.EndsAt.Should().Be(new DateTimeOffset(2026, 12, 3, 12, 2, 0, TimeSpan.Zero));
        result.Event.RoomId.Should().Be(room.Id);
    }

    [Test]
    public async Task AddRoomAsync_PersistsSeparateRoomsCreatedWithTheSameConfiguration()
    {
        var configuration = RoomConfiguration.Create();
        var first = Room.Create(Guid.NewGuid(), Guid.NewGuid().ToString("N"), configuration);
        var second = Room.Create(Guid.NewGuid(), Guid.NewGuid().ToString("N"), configuration);
        await using (var db = new ScattegoriesDbContext(_options))
        {
            var store = new RoomStore(db);
            await store.AddRoomAsync(first);
            await store.AddRoomAsync(second);
        }

        await using var verificationDb = new ScattegoriesDbContext(_options);
        var verificationStore = new RoomStore(verificationDb);
        var savedFirst = (await verificationStore.LoadRoomAsync(first.Id))!.Value.Room;
        var savedSecond = (await verificationStore.LoadRoomAsync(second.Id))!.Value.Room;

        savedFirst.Columns.Should().Equal(configuration.Columns);
        savedSecond.Columns.Should().Equal(configuration.Columns);
        savedFirst.HostMemberId.Should().Be(first.HostMemberId);
        savedSecond.HostMemberId.Should().Be(second.HostMemberId);
    }

    [Test]
    public async Task HandleAsync_RollsBackTheRoomChangeWhenTheRoundInsertFails()
    {
        var room = await SaveLobbyAsync();
        var existingRoundId = Guid.NewGuid();
        await using (var db = new ScattegoriesDbContext(_options))
        {
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO rounds (id, room_id, round_number, started_at, ends_at)
                VALUES ({existingRoundId}, {room.Id}, 1, {StartedAt}, {StartedAt.AddMinutes(2)})
                """);
        }

        Func<Task> start = () => StartAsync(room);

        await start.Should().ThrowAsync<DbUpdateException>();
        await using var verificationDb = new ScattegoriesDbContext(_options);
        var saved = await new RoomStore(verificationDb).LoadRoomAsync(room.Id);
        saved!.Value.Room.Status.Should().Be(RoomStatus.Lobby);
        saved.Value.Version.Should().Be(1);
        var rounds = await ReadRoundsAsync(verificationDb, room.Id);
        rounds.Should().ContainSingle().Which.Id.Should().Be(existingRoundId);
    }

    [Test]
    public async Task StartFromTwoLoadedVersions_PersistsExactlyOneRound()
    {
        var room = await SaveLobbyAsync();
        await using var firstDb = new ScattegoriesDbContext(_options);
        await using var secondDb = new ScattegoriesDbContext(_options);
        var firstStore = new StartGameStore(firstDb);
        var secondStore = new StartGameStore(secondDb);
        var first = (await firstStore.LoadRoomAsync(room.Id))!.Value;
        var second = (await secondStore.LoadRoomAsync(room.Id))!.Value;
        var handler = new StartGameHandler();
        var firstRound = handler.Handle(first.Room, room.HostMemberId, StartedAt).FirstRound;
        var secondRound = handler.Handle(second.Room, room.HostMemberId, StartedAt).FirstRound;

        var outcomes = await Task.WhenAll(
            TrySaveAsync(firstStore, first.Room, firstRound, first.Version),
            TrySaveAsync(secondStore, second.Room, secondRound, second.Version));

        outcomes.Should().ContainSingle(outcome => outcome);
        await using var verificationDb = new ScattegoriesDbContext(_options);
        var saved = await new RoomStore(verificationDb).LoadRoomAsync(room.Id);
        saved!.Value.Room.Status.Should().Be(RoomStatus.InGame);
        saved.Value.Version.Should().Be(2);
        var rounds = await ReadRoundsAsync(verificationDb, room.Id);
        rounds.Should().ContainSingle();
    }

    private async Task<Room> SaveLobbyAsync()
    {
        var configuration = RoomConfiguration.Create(
            columns: [new("country", "Država"), new("city", "Grad")],
            roundDuration: TimeSpan.FromMinutes(2));
        var room = Room.Create(Guid.NewGuid(), Guid.NewGuid().ToString("N"), configuration);
        room.Join(Guid.NewGuid());

        await using var db = new ScattegoriesDbContext(_options);
        await new RoomStore(db).AddRoomAsync(room);
        return room;
    }

    private async Task<StartGameResult> StartAsync(Room room)
    {
        await using var db = new ScattegoriesDbContext(_options);
        return await new StartGameHandler().HandleAsync(new StartGameStore(db), room.Id, room.HostMemberId, StartedAt);
    }

    private static async Task<bool> TrySaveAsync(
        StartGameStore store,
        Room room,
        Round round,
        long version)
    {
        try
        {
            await store.SaveStartedGameAsync(room, round, version);
            return true;
        }
        catch (GameStartConflictException)
        {
            return false;
        }
    }

    private static Task<List<SavedRound>> ReadRoundsAsync(ScattegoriesDbContext db, Guid roomId)
        => db.Database.SqlQuery<SavedRound>($"""
            SELECT id AS "Id", round_number AS "Number", started_at AS "StartedAt", ends_at AS "EndsAt"
            FROM rounds
            WHERE room_id = {roomId}
            """).ToListAsync();

    private sealed record SavedRound(Guid Id, int Number, DateTimeOffset StartedAt, DateTimeOffset EndsAt);
}
