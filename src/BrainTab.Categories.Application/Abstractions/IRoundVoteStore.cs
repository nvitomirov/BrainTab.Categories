using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;

namespace BrainTab.Categories.Application.Abstractions;

public interface IRoundVoteStore
{
    Task UpdateVoteAsync(Guid roundId, Guid voterId, Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken);
}
