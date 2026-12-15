using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;

namespace BrainTab.Categories.Application.Rounds.Commands.ContinueRound;

public sealed record ContinueRoundResult(Guid CommandId, string RoomCode, Guid RoundId, Guid PlayerId,
    bool Ready, Guid[] WaitingFor, int StateVersion, Guid? NextRoundId, bool Mock = false);

public sealed class ContinueRoundHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public Task<ContinueRoundResult> HandleAsync(string code, Guid roundId, Guid commandId, CancellationToken token)
    {
        if (roundId == Guid.Empty)
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "Round ID required.");
        return rooms.ContinueAsync(RoomRequest.RequireParticipant(current), RoomRequest.NormalizeCode(code),
            roundId, RoomRequest.ValidateCommandId(commandId), token);
    }
}
