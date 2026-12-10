using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;

namespace BrainTab.Categories.Application.Rounds.Commands.SubmitRoundAnswers;

public sealed class SubmitRoundAnswersHandler(IRoundStore store, TimeProvider clock)
{
    public Task<RoundReviewStarted?> HandleAsync(
        Guid roundId,
        Guid memberId,
        IReadOnlyList<RoundAnswer> answers,
        CancellationToken cancellationToken = default)
        => store.UpdateAsync(roundId, round => round.SubmitAnswers(memberId, answers, clock.GetUtcNow()), cancellationToken);
}
