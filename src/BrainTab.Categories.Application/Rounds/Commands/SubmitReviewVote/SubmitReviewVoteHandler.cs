using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rounds.Commands.CastRoundVote;
using BrainTab.Categories.Application.Rounds.Reviews;
using BrainTab.Categories.Domain.Rounds;

namespace BrainTab.Categories.Application.Rounds.Commands.SubmitReviewVote;

public sealed class SubmitReviewVoteHandler(ReviewMembership membership, CastRoundVoteHandler castVote)
{
    public async Task<Guid> HandleAsync(
        string roomCode, Guid roundId, Guid authorId, string columnId, bool accepted, CancellationToken cancellationToken)
    {
        var memberId = await membership.ResolveAsync(roomCode, roundId, cancellationToken);
        try
        {
            await castVote.HandleAsync(roundId, columnId, memberId, authorId, isRejection: !accepted, cancellationToken);
        }
        catch (RoundVoteRejectedException exception)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, exception.Message);
        }
        catch (KeyNotFoundException exception)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, exception.Message);
        }

        return memberId;
    }
}
