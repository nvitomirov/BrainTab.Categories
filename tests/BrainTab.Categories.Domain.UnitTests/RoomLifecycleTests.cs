using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Domain.UnitTests;

public class RoomLifecycleTests
{
    [Test]
    public void LateJoinPreservesDeadlineAndOwnerTransfersUntilLastExit()
    {
        var now = DateTimeOffset.UtcNow;
        var room = TestGame.CreateRoom(Guid.NewGuid(), "ABC123", 3);
        room.Join(Guid.NewGuid());
        room.StartGame(room.HostMemberId);
        var round = Round.Start(room, now);
        var deadline = round.EndsAt;
        room.Join(Guid.NewGuid());
        round.Admit(room.Members.Last().Id, now.AddSeconds(1));
        round.EndsAt.Should().Be(deadline);
        round.Submissions.Should().HaveCount(3);
        room.Leave(room.HostMemberId, now);
        room.HostMemberId.Should().Be(room.Members[1].Id);
        room.Leave(room.HostMemberId, now);
        room.Status.Should().Be(RoomStatus.InGame);
        room.CanContinue.Should().BeFalse();
        room.Leave(room.HostMemberId, now);
        room.Status.Should().Be(RoomStatus.Closed);
    }

    [Test]
    public void DisconnectReservesTheSeatAndReconnectKeepsMembership()
    {
        var now = DateTimeOffset.UtcNow;
        var room = TestGame.CreateRoom(Guid.NewGuid(), "ABC123", 2);
        room.Join(Guid.NewGuid());
        var host = room.Members.First();
        host.Disconnect(now, TimeSpan.FromMinutes(1));
        host.Disconnect(now.AddSeconds(10), TimeSpan.FromMinutes(1));
        host.ReconnectDeadline.Should().Be(now.AddMinutes(1));
        Assert.Throws<InvalidOperationException>(() => room.Join(Guid.NewGuid()));
        host.Reconnect(now.AddSeconds(59));
        host.Status.Should().Be(RoomMemberStatus.Connected);
        room.HostMemberId.Should().Be(host.Id);
    }
}
