using BrainTab.Categories.Domain.Participants;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rooms.Events;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Domain.UnitTests.Rooms;

public class RoomTests
{
    private const string InvitationCode = "K7M4PX";

    [Test]
    public void Join_AfterStartAllowsNewMembersUpToCapacity()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);
        var guest = Guid.NewGuid();
        room.Join(guest);
        room.StartGame(room.HostMemberId);

        room.Join(guest).Should().BeFalse();
        room.Join(Guid.NewGuid()).Should().BeTrue();
        room.PlayerCount.Should().Be(3);
        room.PlayerJoinedEvents.Should().HaveCount(2);
    }


    [Test]
    public void Create_AssignsProvidedCode()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);

        room.Code.Should().Be(InvitationCode);
    }

    [Test]
    public void Create_StartsRoomInLobby()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);

        room.Status.Should().Be(RoomStatus.Lobby);
    }

    [Test]
    public void Create_SetsDefaultColumnsInOrder()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);

        room.Columns.Should().Equal(
            new RoomColumn("city", "Grad"),
            new RoomColumn("country", "Država"),
            new RoomColumn("mountain", "Planina"),
            new RoomColumn("animal", "Životinja"),
            new RoomColumn("plant", "Biljka"),
            new RoomColumn("object", "Predmet"),
            new RoomColumn("name", "Ime"));
    }

    [Test]
    public void Create_AllowsAppendingACustomColumnToTheDefaultColumns()
    {
        var river = new RoomColumn("custom-river", "Reka");
        var configuration = TestGame.Configuration(
            columns: [.. TestGame.Serbian.Columns, river]);

        var room = Room.Create(Guid.NewGuid(), InvitationCode, configuration);

        room.Columns.Should().Equal(TestGame.Serbian.Columns.Append(river));
    }

    [Test]
    public void Create_UsesTheConfiguredCapacityAndColumnOrder()
    {
        var country = new RoomColumn("country", "Država");
        var city = new RoomColumn("city", "Grad");
        var columns = new List<RoomColumn> { country, city };
        var configuration = TestGame.Configuration(playerCapacity: 3, columns: columns);

        var room = Room.Create(Guid.NewGuid(), InvitationCode, configuration);

        room.PlayerCapacity.Should().Be(3);
        room.Columns.Should().Equal(country, city);
    }

    [Test]
    public void Create_KeepsTheConfiguredColumnsWhenTheInputListChanges()
    {
        var city = new RoomColumn("city", "Grad");
        var columns = new List<RoomColumn> { city };
        var configuration = TestGame.Configuration(columns: columns);
        var room = Room.Create(Guid.NewGuid(), InvitationCode, configuration);

        columns.Clear();

        room.Columns.Should().Equal(city);
    }

    [Test]
    public void Create_MakesTheCreatorTheOnlyMemberAndHost()
    {
        var participantId = Guid.NewGuid();

        var room = TestGame.CreateRoom(participantId, InvitationCode);

        var host = room.Members.Should().ContainSingle().Which;
        host.ParticipantId.Should().Be(participantId);
        room.HostMemberId.Should().Be(host.Id);
        room.PlayerJoinedEvents.Should().BeEmpty();
    }

    [Test]
    public void Create_RejectsAnEmptyParticipantId()
    {
        Action createRoom = () => TestGame.CreateRoom(Guid.Empty, InvitationCode);

        createRoom.Should().Throw<ArgumentException>()
            .WithParameterName("participantId");
    }

    [Test]
    public void Create_GivesTheSameParticipantSeparateMembershipsInDifferentRooms()
    {
        var participant = Participant.Create("Ana");

        var firstRoom = TestGame.CreateRoom(participant.Id, InvitationCode);
        var secondRoom = TestGame.CreateRoom(participant.Id, "M3X7KP");

        var firstMember = firstRoom.Members.Single();
        var secondMember = secondRoom.Members.Single();
        secondMember.Id.Should().NotBe(firstMember.Id);
        firstMember.ParticipantId.Should().Be(participant.Id);
        secondMember.ParticipantId.Should().Be(participant.Id);
    }

    [TestCase(2)]
    [TestCase(4)]
    [TestCase(8)]
    public void Create_CountsTheHostAsOnePlayerWithinTheSelectedCapacity(int playerCapacity)
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode, playerCapacity);

        room.PlayerCapacity.Should().Be(playerCapacity);
        room.PlayerCount.Should().Be(1);
    }

    [Test]
    public void Create_DefaultsToFourPlayerCapacity()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);

        room.PlayerCapacity.Should().Be(4);
    }

    [TestCase(1)]
    [TestCase(9)]
    public void Create_RejectsCapacityOutsideTwoToEightPlayers(int playerCapacity)
    {
        Action createRoom = () => TestGame.CreateRoom(Guid.NewGuid(), InvitationCode, playerCapacity);

        createRoom.Should().Throw<ArgumentOutOfRangeException>()
            .WithParameterName("playerCapacity");
    }

    [Test]
    public void Join_AddsASecondParticipantWithTheSameNickname()
    {
        var host = Participant.Create("Ana");
        var guest = Participant.Create("Ana");
        var room = TestGame.CreateRoom(host.Id, InvitationCode);

        var added = room.Join(guest.Id);

        added.Should().BeTrue();
        room.PlayerCount.Should().Be(2);
        var hostMember = room.Members.Single(member => member.ParticipantId == host.Id);
        var guestMember = room.Members.Single(member => member.ParticipantId == guest.Id);
        guestMember.Id.Should().NotBe(hostMember.Id);
        room.HostMemberId.Should().Be(hostMember.Id);
        room.PlayerJoinedEvents.Should().Equal(new PlayerJoined(room.Id, guestMember.Id));
    }

    [Test]
    public void Join_KeepsTheExistingMembershipWhenRetriedInAFullRoom()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode, playerCapacity: 2);
        var guestId = Guid.NewGuid();
        room.Join(guestId);
        var guestMemberId = room.Members.Single(member => member.ParticipantId == guestId).Id;

        var added = room.Join(guestId);

        added.Should().BeFalse();
        room.PlayerCount.Should().Be(2);
        room.Members.Single(member => member.ParticipantId == guestId).Id.Should().Be(guestMemberId);
        room.PlayerJoinedEvents.Should().Equal(new PlayerJoined(room.Id, guestMemberId));
    }

    [Test]
    public void Join_RejectsANewParticipantWhenTheRoomIsFull()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode, playerCapacity: 2);
        room.Join(Guid.NewGuid());
        var thirdParticipantId = Guid.NewGuid();

        Action join = () => room.Join(thirdParticipantId);

        join.Should().Throw<InvalidOperationException>();
        room.PlayerCount.Should().Be(2);
        room.Members.Should().NotContain(member => member.ParticipantId == thirdParticipantId);
        var guestMember = room.Members.Single(member => member.Id != room.HostMemberId);
        room.PlayerJoinedEvents.Should().Equal(new PlayerJoined(room.Id, guestMember.Id));
    }

    [Test]
    public void Join_RejectsAnEmptyParticipantId()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);

        Action join = () => room.Join(Guid.Empty);

        join.Should().Throw<ArgumentException>().WithParameterName("participantId");
        room.PlayerCount.Should().Be(1);
        room.PlayerJoinedEvents.Should().BeEmpty();
    }

    [Test]
    public void StartGame_RejectsAGuestWithoutChangingTheRoomStatus()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);
        var guestParticipantId = Guid.NewGuid();
        room.Join(guestParticipantId);
        var guestMember = room.Members.Single(member => member.ParticipantId == guestParticipantId);

        Action startAsGuest = () => room.StartGame(guestMember.Id);

        startAsGuest.Should().Throw<UnauthorizedAccessException>();
        room.Status.Should().Be(RoomStatus.Lobby);
    }

    [Test]
    public void StartGame_MovesTheRoomToInGameAndReturnsAnEventWhenTheHostStartsIt()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode, playerCapacity: 4);
        room.Join(Guid.NewGuid());

        var gameStarted = room.StartGame(room.HostMemberId);

        room.Status.Should().Be(RoomStatus.InGame);
        gameStarted.Should().Be(new GameStarted(room.Id));
    }

    [Test]
    public void StartGame_RejectsTheHostWhenThereIsOnlyOnePlayer()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);

        Action start = () => room.StartGame(room.HostMemberId);

        start.Should().Throw<InvalidOperationException>();
        room.Status.Should().Be(RoomStatus.Lobby);
    }

    [Test]
    public void StartGame_RejectsASecondStart()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), InvitationCode);
        room.Join(Guid.NewGuid());
        room.StartGame(room.HostMemberId);

        Action startAgain = () => room.StartGame(room.HostMemberId);

        startAgain.Should().Throw<InvalidOperationException>();
        room.Status.Should().Be(RoomStatus.InGame);
    }
}
