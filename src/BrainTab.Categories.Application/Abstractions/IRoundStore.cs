using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;

namespace BrainTab.Categories.Application.Abstractions;

public interface IRoundStore
{
    /// <summary>
    /// Applies an update while holding exclusive access to the round. Persists its changes
    /// and any returned review event atomically. A null event still allows changes to be saved.
    /// </summary>
    /// <exception cref="KeyNotFoundException">The requested round does not exist.</exception>
    Task<RoundReviewStarted?> UpdateAsync(
        Guid roundId,
        Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken = default);
}
