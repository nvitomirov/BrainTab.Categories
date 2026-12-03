using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;

namespace BrainTab.Scattegories.Application.Abstractions;

public interface IStartGameStore
{
    Task<(Room Room, long Version)?> LoadRoomAsync(Guid roomId, CancellationToken cancellationToken = default);

    Task SaveStartedGameAsync(
        Room room,
        Round firstRound,
        long expectedVersion,
        CancellationToken cancellationToken = default);
}
