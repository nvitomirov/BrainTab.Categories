using BrainTab.Categories.Application.Abstractions;

namespace BrainTab.Categories.Application.Rounds.Commands.CastRoundVote;

public sealed class CastRoundVoteHandler(IRoundVoteStore store, TimeProvider clock)
{
    public Task HandleAsync(
        Guid roundId,
        string categoryKey,
        Guid voterId,
        Guid authorId,
        bool isRejection,
        CancellationToken cancellationToken = default)
        => store.UpdateVoteAsync(roundId, voterId, round =>
        {
            var now = clock.GetUtcNow();
            round.CastVote(categoryKey, voterId, authorId, isRejection, now);
            return round.AdvanceReview(now);
        }, cancellationToken);
}
