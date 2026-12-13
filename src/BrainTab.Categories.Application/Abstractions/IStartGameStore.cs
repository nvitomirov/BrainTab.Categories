using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Abstractions;

public interface IStartGameStore
{
    Task<RoomView> StartAsync(Guid participantId, string code, string? commandId,
        Func<Room, StartGameResult> start, CancellationToken cancellationToken);
}
