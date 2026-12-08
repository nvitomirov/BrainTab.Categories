using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Domain.Rounds;
using BrainTab.Scattegories.Domain.Rounds.Events;

namespace BrainTab.Scattegories.Application.Rounds.Commands.SubmitRoundAnswers;

public sealed class SubmitRoundAnswersHandler(IRoundStore store, TimeProvider clock)
{
    public Task<RoundReviewStarted?> HandleAsync(
        Guid roundId,
        Guid memberId,
        IReadOnlyList<RoundAnswer> answers,
        CancellationToken cancellationToken = default)
        => store.UpdateAsync(roundId, round => round.SubmitAnswers(memberId, answers, clock.GetUtcNow()), cancellationToken);
}
