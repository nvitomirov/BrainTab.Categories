using BrainTab.Categories.Application.Abstractions;

namespace BrainTab.Categories.Application.Rounds.Commands.CastRoundVote;

public sealed class CastRoundVoteHandler(IRoundStore store, TimeProvider clock)
{
    public Task HandleAsync(
        Guid roundId,
        string categoryKey,
        Guid voterId,
        Guid authorId,
        bool isRejection,
        CancellationToken cancellationToken = default)
        => store.UpdateAsync(roundId, round =>
        {
            round.CastVote(categoryKey, voterId, authorId, isRejection, clock.GetUtcNow());
            return null;
        }, cancellationToken);
}
