using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;

namespace BrainTab.Scattegories.Application.Games.Commands.StartGame;

public sealed class StartGameHandler
{
    public async Task<StartGameResult> HandleAsync(
        IStartGameStore store,
        Guid roomId,
        Guid requestingMemberId,
        DateTimeOffset startedAt,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(store);

        var (room, version) = await store.LoadRoomAsync(roomId, cancellationToken)
            ?? throw new KeyNotFoundException($"Room '{roomId}' was not found.");

        var result = Handle(room, requestingMemberId, startedAt);
        await store.SaveStartedGameAsync(room, result.FirstRound, version, cancellationToken);

        return result;
    }

    public StartGameResult Handle(Room room, Guid requestingMemberId, DateTimeOffset startedAt)
    {
        ArgumentNullException.ThrowIfNull(room);

        var firstRound = Round.Start(room.Id, startedAt, room.Configuration.RoundDuration);
        var gameStarted = room.StartGame(requestingMemberId);

        return new StartGameResult(firstRound, gameStarted);
    }
}
