using BrainTab.Scattegories.Application.Games.Commands.StartGame;
using BrainTab.Scattegories.Domain.Rooms;

namespace BrainTab.Scattegories.Application.Abstractions;

public interface IGameStore
{
    Task<(Room Room, long Version)?> LoadRoomAsync(Guid roomId, CancellationToken cancellationToken = default);

    Task SaveStartedGameAsync(
        Room room,
        StartGameResult startedGame,
        long expectedVersion,
        CancellationToken cancellationToken = default);
}
