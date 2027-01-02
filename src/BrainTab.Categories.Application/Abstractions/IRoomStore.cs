using BrainTab.Categories.Application.Rounds.Commands.ContinueRound;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Abstractions;

public interface IRoomStore
{
    Task<RoomView> CreateAsync(Guid participantId, RoomSelection selection, Guid commandId, CancellationToken cancellationToken);
    Task<RoomView> JoinAsync(Guid participantId, string code, Guid commandId, CancellationToken cancellationToken);
    Task<RoomView> StartAsync(Guid participantId, string code, Guid commandId,
        Func<Room, StartGameResult> start, CancellationToken cancellationToken);
    Task<RoomView> GetAsync(Guid participantId, string code, CancellationToken cancellationToken, Guid? roundId = null);
    Task<RoomView> ChangeLetterPreviewAsync(Guid participantId, string code, Guid roundId, Guid commandId, bool redraw, CancellationToken token);
    Task<ContinueRoundResult> ContinueAsync(Guid participantId, string code, Guid roundId, Guid commandId, CancellationToken token);
}
