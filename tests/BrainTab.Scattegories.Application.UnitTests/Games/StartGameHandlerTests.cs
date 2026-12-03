using BrainTab.Scattegories.Application.Games.Commands.StartGame;
using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rooms.Events;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Scattegories.Application.UnitTests.Games;

public class StartGameHandlerTests
{
    private static readonly DateTimeOffset StartedAt = new(2026, 12, 3, 12, 0, 0, TimeSpan.Zero);

    [Test]
    public void Handle_StartsTheGameAndReturnsTheFirstRoundAndEvent()
    {
        var configuration = RoomConfiguration.Create(roundDuration: TimeSpan.FromMinutes(2));
        var room = Room.Create(Guid.NewGuid(), "K7M4PX", configuration);
        room.Join(Guid.NewGuid());
        var handler = new StartGameHandler();

        var result = handler.Handle(room, room.HostMemberId, StartedAt);

        room.Status.Should().Be(RoomStatus.InGame);
        result.FirstRound.RoomId.Should().Be(room.Id);
        result.FirstRound.StartedAt.Should().Be(StartedAt);
        result.FirstRound.EndsAt.Should().Be(new DateTimeOffset(2026, 12, 3, 12, 2, 0, TimeSpan.Zero));
        result.Event.Should().Be(new GameStarted(room.Id));
    }

    [Test]
    public void Handle_LeavesTheRoomInTheLobbyWhenTheGuestTriesToStart()
    {
        var room = Room.Create(Guid.NewGuid(), "K7M4PX");
        var guestParticipantId = Guid.NewGuid();
        room.Join(guestParticipantId);
        var guest = room.Members.Single(member => member.ParticipantId == guestParticipantId);
        var handler = new StartGameHandler();

        Action start = () => handler.Handle(room, guest.Id, StartedAt);

        start.Should().Throw<UnauthorizedAccessException>();
        room.Status.Should().Be(RoomStatus.Lobby);
    }

    [Test]
    public void Handle_LeavesTheRoomInTheLobbyWhenTheDeadlineCannotBeCreated()
    {
        var room = Room.Create(Guid.NewGuid(), "K7M4PX");
        room.Join(Guid.NewGuid());
        var handler = new StartGameHandler();

        Action start = () => handler.Handle(room, room.HostMemberId, DateTimeOffset.MaxValue);

        start.Should().Throw<ArgumentOutOfRangeException>();
        room.Status.Should().Be(RoomStatus.Lobby);
    }
}
