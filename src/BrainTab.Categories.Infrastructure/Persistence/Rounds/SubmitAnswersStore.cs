using BrainTab.Categories.Application.Rounds.Commands.SubmitRoundAnswers;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Commands;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public sealed class SubmitAnswersStore(CategoriesDbContext database, CommandExecutor commands) : ISubmitAnswersStore
{
    public Task<SubmitAnswersResult> SubmitAsync(SubmitAnswersCommand command, Func<Round, Guid, SubmittedAnswers> submit,
        CancellationToken cancellationToken)
        => commands.ExecuteAsync(command.ParticipantId, command.CommandId, new { submitAnswers = command }, async () =>
        {
            var (roomId, memberId, version) = await RoundStore.LockForMemberAsync(database, command.RoomCode,
                command.RoundId, command.ParticipantId, cancellationToken);
            using var gameScope = commands.BeginGameScope(roomId, command.RoundId);
            SubmittedAnswers? submission = null;
            await RoundStore.ApplyLockedUpdateAsync(database, command.RoundId, round =>
            {
                submission = submit(round, memberId);
                return submission.Review;
            }, cancellationToken);
            return new SubmitAnswersResult(submission!.SubmittedAt, submission.IsFirstSubmission,
                submission.Review is not null, version + 1);
        }, cancellationToken);
}
