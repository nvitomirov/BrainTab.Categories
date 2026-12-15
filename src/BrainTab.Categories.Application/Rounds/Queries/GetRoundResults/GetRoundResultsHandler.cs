using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;

namespace BrainTab.Categories.Application.Rounds.Queries.GetRoundResults;

public sealed class GetRoundResultsHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public async Task<RoomView> HandleAsync(string code, Guid roundId, CancellationToken token)
    {
        var room = await rooms.GetAsync(RoomRequest.RequireParticipant(current), RoomRequest.NormalizeCode(code), token, roundId);
        if (room.Round?.Id != roundId)
            throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "Round not found.");
        if (room.Round.Results is null)
            throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Results are not ready.");
        return room;
    }
}
