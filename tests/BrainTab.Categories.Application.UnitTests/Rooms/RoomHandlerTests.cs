using BrainTab.Categories.Application.Rounds.Commands.ContinueRound;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rooms;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Application.UnitTests.Rooms;

public sealed class RoomHandlerTests
{
    private readonly ICurrentParticipant _player = new Player(Guid.NewGuid());
    private readonly IRoomStore _store = new UnexpectedStore();

    [TestCase("create")]
    [TestCase("join")]
    [TestCase("get")]
    public async Task MissingSessionStopsBeforeStorage(string operation)
    {
        var anonymous = new Player(null);
        Func<Task> act = () => operation switch
        {
            "create" => new CreateRoomHandler(anonymous, _store).HandleAsync(Guid.NewGuid(), null, null, null, null, default),
            "join" => new JoinRoomHandler(anonymous, _store).HandleAsync("ABC123", Guid.NewGuid(), default),
            _ => new GetRoomHandler(anonymous, _store).HandleAsync("ABC123", default)
        };
        (await act.Should().ThrowAsync<ApplicationRequestException>()).Which.Failure
            .Should().Be(ApplicationRequestFailure.Unauthorized);
    }

    [TestCase("ABC12")]
    [TestCase("ABC1234")]
    [TestCase("АBC123")] // Cyrillic A
    [TestCase("12_456")]
    public async Task ReadRejectsMalformedInvitationCodes(string code)
    {
        Func<Task> read = () => new GetRoomHandler(_player, _store).HandleAsync(code, default);
        (await read.Should().ThrowAsync<ApplicationRequestException>()).Which.Failure
            .Should().Be(ApplicationRequestFailure.Invalid);
    }

    [TestCase("  abc123  ")]
    [TestCase(" zepakotiva ")]
    public async Task ValidInvitationCodesReachStorage(string code)
    {
        // The sentinel store establishes that validation accepted the code.
        Func<Task> read = () => new GetRoomHandler(_player, _store).HandleAsync(code, default);
        (await read.Should().ThrowAsync<AssertionException>()).Which.Message.Should().Be("Unexpected room lookup.");
    }

    [Test]
    public async Task JoinRejectsEmptyCommandId()
    {
        Func<Task> join = () => new JoinRoomHandler(_player, _store).HandleAsync("ABC123", Guid.Empty, default);
        (await join.Should().ThrowAsync<ApplicationRequestException>()).Which.Failure
            .Should().Be(ApplicationRequestFailure.Invalid);
    }

    [TestCase("city\0", "City")]
    [TestCase("city", "Ci\0ty")]
    public async Task CreateRejectsColumnsThatCannotBeStoredInPostgreSql(string key, string label)
    {
        Func<Task> create = () => new CreateRoomHandler(_player, _store)
            .HandleAsync(Guid.NewGuid(), null, null, [new RoomColumn(key, label)], null, default);
        (await create.Should().ThrowAsync<ApplicationRequestException>()).Which.Failure
            .Should().Be(ApplicationRequestFailure.Invalid);
    }

    private sealed record Player(Guid? Id) : ICurrentParticipant;

    private sealed class UnexpectedStore : IRoomStore
    {
        public Task<RoomView> CreateAsync(Guid participantId, RoomSelection selection, Guid commandId,
            CancellationToken cancellationToken) => throw new AssertionException("Unexpected room creation.");

        public Task<RoomView> JoinAsync(Guid participantId, string code, Guid commandId,
            CancellationToken cancellationToken) => throw new AssertionException("Unexpected room join.");

        public Task<RoomView> StartAsync(Guid participantId, string code, Guid commandId,
            Func<Room, StartGameResult> start, CancellationToken cancellationToken)
            => throw new AssertionException("Unexpected game start.");

        public Task<RoomView> ChangeLetterPreviewAsync(Guid participantId, string code, Guid roundId, Guid commandId, bool redraw, CancellationToken token)
            => throw new AssertionException("Unexpected letter preview.");

        public Task<ContinueRoundResult> ContinueAsync(Guid participantId, string code, Guid roundId, Guid commandId, CancellationToken token)
            => throw new AssertionException("Unexpected continuation.");

        public Task<RoomView> GetAsync(Guid participantId, string code, CancellationToken cancellationToken, Guid? roundId = null)
            => throw new AssertionException("Unexpected room lookup.");
    }
}
