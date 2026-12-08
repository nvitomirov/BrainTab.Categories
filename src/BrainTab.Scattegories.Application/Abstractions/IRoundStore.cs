using BrainTab.Scattegories.Domain.Rounds;
using BrainTab.Scattegories.Domain.Rounds.Events;

namespace BrainTab.Scattegories.Application.Abstractions;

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
