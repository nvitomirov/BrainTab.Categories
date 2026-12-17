using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;

namespace BrainTab.Categories.Application.Rounds.Commands.SubmitRoundAnswers;

public sealed record SubmitAnswersCommand(Guid ParticipantId, string RoomCode, Guid RoundId, Guid CommandId);

public sealed record SubmittedAnswers(DateTimeOffset SubmittedAt, bool IsFirstSubmission, RoundReviewStarted? Review);

public sealed record SubmitAnswersResult(DateTimeOffset SubmittedAt, bool IsFirstSubmission, bool Reviewing, int StateVersion);

public interface ISubmitAnswersStore
{
    Task<SubmitAnswersResult> SubmitAsync(SubmitAnswersCommand command, Func<Round, Guid, SubmittedAnswers> submit,
        CancellationToken cancellationToken);
}

public sealed class SubmitSavedAnswersHandler(ICurrentParticipant current, ISubmitAnswersStore store, TimeProvider clock)
{
    public Task<SubmitAnswersResult> HandleAsync(string code, Guid roundId, Guid commandId,
        CancellationToken cancellationToken)
    {
        var participant = RoomRequest.RequireParticipant(current);
        if (roundId == Guid.Empty)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "A round UUID is required.");
        }

        var command = new SubmitAnswersCommand(participant, RoomRequest.NormalizeCode(code), roundId,
            RoomRequest.ValidateCommandId(commandId));
        return store.SubmitAsync(command, (round, memberId) =>
        {
            // Read server time only after acquiring the round lock.
            var now = clock.GetUtcNow();
            try
            {
                var (first, review) = round.SubmitSavedAnswers(memberId, now);
                return new SubmittedAnswers(now, first, review);
            }
            catch (InvalidOperationException)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Answers cannot be submitted in the current round state.");
            }
        }, cancellationToken);
    }
}
