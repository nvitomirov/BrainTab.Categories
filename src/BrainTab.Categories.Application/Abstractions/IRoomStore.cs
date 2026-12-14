using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Abstractions;

public interface IRoomStore
{
    Task<RoomView> CreateAsync(Guid participantId, RoomConfiguration configuration, string? commandId, CancellationToken cancellationToken);
    Task<RoomView> JoinAsync(Guid participantId, string code, string? commandId, CancellationToken cancellationToken);
    Task<RoomView> StartAsync(Guid participantId, string code, string? commandId,
        Func<Room, StartGameResult> start, CancellationToken cancellationToken);
    Task<RoomView> GetAsync(Guid participantId, string code, CancellationToken cancellationToken);
}
