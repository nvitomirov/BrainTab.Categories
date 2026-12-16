using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Rooms;

namespace BrainTab.Categories.Application.Games.Commands.FinishGame;

public sealed class FinishGameHandler(ICurrentParticipant current, IRoomLifecycle lifecycle)
{
    public Task<RoomExit> HandleAsync(string code, Guid commandId, CancellationToken token)
        => lifecycle.ExitAsync(RoomRequest.RequireParticipant(current), RoomRequest.NormalizeCode(code),
            RoomRequest.ValidateCommandId(commandId), true, token);
}
