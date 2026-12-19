using BrainTab.Categories.Application.Rounds.Commands.SubmitReviewVote;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;
using BrainTab.Categories.Infrastructure.Persistence.Commands;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public sealed class SubmitReviewVoteStore(CategoriesDbContext database, CommandExecutor commands) : ISubmitReviewVoteStore
{
    public Task<ReviewVoteResult> SubmitAsync(SubmitReviewVoteCommand command,
        Func<Round, Guid, RoundReviewStarted?> vote, CancellationToken cancellationToken)
        => commands.ExecuteAsync(command.ParticipantId, command.CommandId, new { submitReviewVote = command }, async () =>
        {
            var (roomId, memberId, _) = await RoundStore.LockForMemberAsync(database, command.RoomCode,
                command.RoundId, command.ParticipantId, cancellationToken);
            using var scope = commands.BeginGameScope(roomId, command.RoundId);
            await RoundStore.ApplyLockedUpdateAsync(database, command.RoundId,
                round => vote(round, memberId), cancellationToken);
            return new ReviewVoteResult(command.CommandId, command.RoomCode, command.RoundId, command.AnswerId,
                memberId, command.Accepted);
        }, cancellationToken);
}
