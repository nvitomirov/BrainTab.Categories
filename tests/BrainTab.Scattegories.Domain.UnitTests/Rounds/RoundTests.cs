using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Scattegories.Domain.UnitTests.Rounds;

public class RoundTests
{
    [Test]
    public void Start_SetsTheDeadlineFromTheRoomConfiguration()
    {
        var room = Room.Create(Guid.NewGuid(), "K7M4PX");
        var startedAt = new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero);

        var round = Round.Start(room.Id, startedAt, room.Configuration.RoundDuration);

        round.Id.Should().NotBeEmpty();
        round.RoomId.Should().Be(room.Id);
        round.StartedAt.Should().Be(startedAt);
        round.EndsAt.Should().Be(new DateTimeOffset(2026, 12, 2, 12, 1, 30, TimeSpan.Zero));
    }
}
