using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Domain.Rounds;

namespace BrainTab.Categories.Application.Rounds.Commands.SaveRoundDraft;

public sealed class SaveRoundDraftHandler(IRoundStore store, TimeProvider clock)
{
    public Task HandleAsync(
        Guid roundId,
        Guid memberId,
        IReadOnlyList<RoundAnswer> answers,
        CancellationToken cancellationToken = default)
        => store.UpdateAsync(roundId, round =>
        {
            round.SaveDraft(memberId, answers, clock.GetUtcNow());
            return null;
        }, cancellationToken);
}
