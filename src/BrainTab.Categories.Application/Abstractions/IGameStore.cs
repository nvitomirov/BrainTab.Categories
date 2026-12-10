using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Abstractions;

public interface IGameStore
{
    Task<(Room Room, long Version)?> LoadRoomAsync(Guid roomId, CancellationToken cancellationToken = default);

    Task SaveStartedGameAsync(
        Room room,
        StartGameResult startedGame,
        long expectedVersion,
        CancellationToken cancellationToken = default);
}
