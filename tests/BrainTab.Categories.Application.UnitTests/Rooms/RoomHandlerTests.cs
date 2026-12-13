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
            "create" => new CreateRoomHandler(anonymous, _store).HandleAsync(null, null, null, null, default),
            "join" => new JoinRoomHandler(anonymous, _store).HandleAsync("ABC123", null, default),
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

    [TestCase(" ")]
    [TestCase("bad\0id")]
    public async Task JoinRejectsInvalidCommandIds(string commandId)
    {
        Func<Task> join = () => new JoinRoomHandler(_player, _store).HandleAsync("ABC123", commandId, default);
        (await join.Should().ThrowAsync<ApplicationRequestException>()).Which.Failure
            .Should().Be(ApplicationRequestFailure.Invalid);
    }

    [TestCase("city\0", "City")]
    [TestCase("city", "Ci\0ty")]
    public async Task CreateRejectsColumnsThatCannotBeStoredInPostgreSql(string key, string label)
    {
        Func<Task> create = () => new CreateRoomHandler(_player, _store)
            .HandleAsync(null, null, null, [new RoomColumn(key, label)], default);
        (await create.Should().ThrowAsync<ApplicationRequestException>()).Which.Failure
            .Should().Be(ApplicationRequestFailure.Invalid);
    }

    private sealed record Player(Guid? Id) : ICurrentParticipant;

    private sealed class UnexpectedStore : IRoomStore
    {
        public Task<RoomView> CreateAsync(Guid participantId, RoomConfiguration configuration, string? commandId,
            CancellationToken cancellationToken) => throw new AssertionException("Unexpected room creation.");

        public Task<RoomView> JoinAsync(Guid participantId, string code, string? commandId,
            CancellationToken cancellationToken) => throw new AssertionException("Unexpected room join.");

        public Task<RoomView> StartAsync(Guid participantId, string code, string? commandId,
            Func<Room, StartGameResult> start, CancellationToken cancellationToken)
            => throw new AssertionException("Unexpected game start.");

        public Task<RoomView> GetAsync(Guid participantId, string code, CancellationToken cancellationToken)
            => throw new AssertionException("Unexpected room lookup.");
    }
}
