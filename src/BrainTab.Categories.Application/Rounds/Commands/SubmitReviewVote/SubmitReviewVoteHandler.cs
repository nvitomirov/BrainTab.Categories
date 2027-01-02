using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;

namespace BrainTab.Categories.Application.Rounds.Commands.SubmitReviewVote;

public sealed record SubmitReviewVoteCommand(Guid ParticipantId, Guid CommandId, string RoomCode,
    Guid RoundId, Guid AnswerId, string ColumnId, bool Accepted);

public sealed record ReviewVoteResult(Guid CommandId, string RoomCode, Guid RoundId, Guid AnswerId,
    Guid VoterId, bool Accepted, bool Mock = false);

public interface ISubmitReviewVoteStore
{
    Task<ReviewVoteResult> SubmitAsync(SubmitReviewVoteCommand command,
        Func<Round, Guid, RoundReviewStarted?> vote, CancellationToken cancellationToken);
}

public sealed class SubmitReviewVoteHandler(ICurrentParticipant current, ISubmitReviewVoteStore store, TimeProvider clock)
{
    public async Task<ReviewVoteResult> HandleAsync(string roomCode, Guid roundId, Guid authorId,
        string columnId, bool accepted, Guid commandId, CancellationToken cancellationToken)
    {
        var command = new SubmitReviewVoteCommand(RoomRequest.RequireParticipant(current),
            RoomRequest.ValidateCommandId(commandId), roomCode.Trim().ToUpperInvariant(), roundId, authorId, columnId, accepted);
        try
        {
            return await store.SubmitAsync(command, (round, voterId) =>
            {
                var now = clock.GetUtcNow();
                round.CastVote(columnId, voterId, authorId, isRejection: !accepted, now);
                return round.AdvanceReview(now);
            }, cancellationToken);
        }
        catch (ApplicationRequestException error) when (error.Failure == ApplicationRequestFailure.Forbidden)
        {
            // Match the review read endpoint without disclosing whether a room exists.
            throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "The round was not found for this participant.");
        }
        catch (RoundVoteRejectedException)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "The vote was rejected under the current review rules.");
        }
    }
}
