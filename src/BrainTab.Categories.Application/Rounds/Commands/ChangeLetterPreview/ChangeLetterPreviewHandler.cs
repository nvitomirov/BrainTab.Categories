using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;

namespace BrainTab.Categories.Application.Rounds.Commands.ChangeLetterPreview;

public sealed class ChangeLetterPreviewHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public Task<RoomView> HandleAsync(string code, Guid roundId, Guid commandId, bool redraw, CancellationToken token)
    {
        if (roundId == Guid.Empty)
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "Round ID required.");
        return rooms.ChangeLetterPreviewAsync(RoomRequest.RequireParticipant(current), RoomRequest.NormalizeCode(code),
            roundId, RoomRequest.ValidateCommandId(commandId), redraw, token);
    }
}
