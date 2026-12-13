using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rooms.Events;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Application.UnitTests.Games;

public class StartGameHandlerTests
{
    private const int RoomVersion = 7;
    private static readonly DateTimeOffset StartedAt = new(2026, 12, 3, 12, 0, 0, TimeSpan.Zero);

    [Test]
    public async Task HandleAsync_StartsTheGameAndSavesTheFirstRoundAndEvent()
    {
        var configuration = RoomConfiguration.Create(roundDuration: TimeSpan.FromMinutes(2));
        var room = Room.Create(Guid.NewGuid(), "K7M4PX", configuration);
        room.Join(Guid.NewGuid());
        var handler = new StartGameHandler(() => "Dž");
        var store = new TestGameStore(room);

        var result = await handler.HandleAsync(store, room.Id, room.HostMemberId, StartedAt);

        room.Status.Should().Be(RoomStatus.InGame);
        result.FirstRound.RoomId.Should().Be(room.Id);
        result.FirstRound.Letter.Should().Be("Dž");
        result.FirstRound.StartedAt.Should().Be(StartedAt);
        result.FirstRound.EndsAt.Should().Be(new DateTimeOffset(2026, 12, 3, 12, 2, 0, TimeSpan.Zero));
        foreach (var member in room.Members)
        {
            result.FirstRound.GetSubmission(member.Id).MemberId.Should().Be(member.Id);
        }

        var review = result.FirstRound.Expire(result.FirstRound.EndsAt)!;
        review.CategoryKey.Should().Be(configuration.Columns[0].Key);
        review.ReviewEndsAt.Should().Be(result.FirstRound.EndsAt + configuration.ReviewDurationPerCategory);
        result.Event.Should().Be(new GameStarted(room.Id));
        var saved = store.SavedGames.Should().ContainSingle().Which;
        saved.Room.Should().BeSameAs(room);
        saved.Result.Should().BeSameAs(result);
        saved.ExpectedVersion.Should().Be(RoomVersion);
    }

    [Test]
    public async Task HandleAsync_LeavesTheRoomInTheLobbyWhenTheGuestTriesToStart()
    {
        var room = Room.Create(Guid.NewGuid(), "K7M4PX");
        var guestParticipantId = Guid.NewGuid();
        room.Join(guestParticipantId);
        var guest = room.Members.Single(member => member.ParticipantId == guestParticipantId);
        var handler = new StartGameHandler();
        var store = new TestGameStore(room);

        Func<Task> start = () => handler.HandleAsync(store, room.Id, guest.Id, StartedAt);

        await start.Should().ThrowAsync<UnauthorizedAccessException>();
        room.Status.Should().Be(RoomStatus.Lobby);
        store.SavedGames.Should().BeEmpty();
    }

    [Test]
    public async Task HandleAsync_LeavesTheRoomInTheLobbyWhenTheDeadlineCannotBeCreated()
    {
        var room = Room.Create(Guid.NewGuid(), "K7M4PX");
        room.Join(Guid.NewGuid());
        var handler = new StartGameHandler();
        var store = new TestGameStore(room);

        Func<Task> start = () => handler.HandleAsync(store, room.Id, room.HostMemberId, DateTimeOffset.MaxValue);

        await start.Should().ThrowAsync<ArgumentOutOfRangeException>();
        room.Status.Should().Be(RoomStatus.Lobby);
        store.SavedGames.Should().BeEmpty();
    }

    private sealed class TestGameStore(Room room) : IGameStore
    {
        public List<(Room Room, StartGameResult Result, int ExpectedVersion)> SavedGames { get; } = [];

        public Task<(Room Room, int Version)?> LoadRoomAsync(
            Guid roomId, CancellationToken cancellationToken = default)
            => Task.FromResult<(Room, int)?>(room.Id == roomId ? (room, RoomVersion) : null);

        public Task SaveStartedGameAsync(
            Room room, StartGameResult startedGame, int expectedVersion, CancellationToken cancellationToken = default)
        {
            SavedGames.Add((room, startedGame, expectedVersion));
            return Task.CompletedTask;
        }
    }
}
