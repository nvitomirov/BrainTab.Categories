using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Abstractions;

public interface IGameStore
{
    Task<(Room Room, int Version)?> LoadRoomAsync(Guid roomId, CancellationToken cancellationToken = default);

    Task SaveStartedGameAsync(
        Room room,
        StartGameResult startedGame,
        int expectedVersion,
        CancellationToken cancellationToken = default);
}
