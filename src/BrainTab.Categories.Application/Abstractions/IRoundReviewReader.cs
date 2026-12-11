using BrainTab.Categories.Domain.Rounds;

namespace BrainTab.Categories.Application.Abstractions;

public interface IRoundReviewReader
{
    Task<Round?> LoadAsync(Guid roundId, CancellationToken cancellationToken);
}
