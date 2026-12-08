using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Domain.Rounds.Events;

namespace BrainTab.Scattegories.Application.Rounds.Commands.ExpireRound;

public sealed class ExpireRoundHandler(IRoundStore store, TimeProvider clock)
{
    public Task<RoundReviewStarted?> HandleAsync(Guid roundId, CancellationToken cancellationToken = default)
        => store.UpdateAsync(roundId, round => round.Expire(clock.GetUtcNow()), cancellationToken);
}
