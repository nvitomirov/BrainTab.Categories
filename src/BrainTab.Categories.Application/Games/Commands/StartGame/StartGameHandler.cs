using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;

namespace BrainTab.Categories.Application.Games.Commands.StartGame;

public sealed class StartGameHandler(Func<string>? drawLetter = null)
{
    public Task<RoomView> StartRoomAsync(IRoomStore store, ICurrentParticipant current,
        string code, Guid commandId, TimeProvider clock, CancellationToken cancellationToken)
    {
        var participantId = RoomRequest.RequireParticipant(current);
        return store.StartAsync(participantId, RoomRequest.NormalizeCode(code), RoomRequest.ValidateCommandId(commandId),
            room =>
            {
                var member = room.Members.SingleOrDefault(m => m.ParticipantId == participantId && m.LeftAt is null);
                if (member is null || member.Id != room.HostMemberId)
                {
                    throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Only the host can start the game.");
                }

                try
                {
                    return StartGame(room, member.Id, clock.GetUtcNow());
                }
                catch (GameAlreadyStartedException)
                {
                    throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                        "The game has already started.", ApplicationErrorCodes.GameStarted);
                }
                catch (InvalidOperationException)
                {
                    throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                        "The game cannot start in its current state.");
                }
            }, cancellationToken);
    }

    public async Task<StartGameResult> HandleAsync(
        IGameStore store,
        Guid roomId,
        Guid requestingMemberId,
        DateTimeOffset startedAt,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(store);

        var (room, version) = await store.LoadRoomAsync(roomId, cancellationToken)
            ?? throw new KeyNotFoundException($"Room '{roomId}' was not found.");

        var result = StartGame(room, requestingMemberId, startedAt);
        await store.SaveStartedGameAsync(room, result, version, cancellationToken);

        return result;
    }

    private StartGameResult StartGame(Room room, Guid requestingMemberId, DateTimeOffset startedAt)
    {
        ArgumentNullException.ThrowIfNull(room);

        var firstRound = drawLetter is null
            ? Round.Start(room, startedAt)
            : Round.Start(room, startedAt, drawLetter());
        var gameStarted = room.StartGame(requestingMemberId);

        return new StartGameResult(firstRound, gameStarted);
    }
}
