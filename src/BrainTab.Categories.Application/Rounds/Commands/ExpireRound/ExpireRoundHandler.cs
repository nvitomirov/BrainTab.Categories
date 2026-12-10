using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Domain.Rounds.Events;

namespace BrainTab.Categories.Application.Rounds.Commands.ExpireRound;

public sealed class ExpireRoundHandler(IRoundStore store, TimeProvider clock)
{
    public Task<RoundReviewStarted?> HandleAsync(Guid roundId, CancellationToken cancellationToken = default)
        => store.UpdateAsync(roundId, round => round.Expire(clock.GetUtcNow()), cancellationToken);
}
