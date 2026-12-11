using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;

namespace BrainTab.Categories.Application.Rounds.Reviews;

public sealed class ReviewMembership(ICurrentParticipant participant, IReviewRoomLookup rooms)
{
    public async Task<Guid> ResolveAsync(string roomCode, Guid roundId, CancellationToken cancellationToken)
    {
        var participantId = participant.Id
            ?? throw new ApplicationRequestException(ApplicationRequestFailure.Unauthorized, "Participant identity is required.");
        return await rooms.FindRoundMemberIdAsync(roundId, roomCode, participantId, cancellationToken)
            ?? throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "The round was not found for this participant.");
    }
}
