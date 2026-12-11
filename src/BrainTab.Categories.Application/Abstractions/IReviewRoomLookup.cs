namespace BrainTab.Categories.Application.Abstractions;

public interface IReviewRoomLookup
{
    Task<Guid?> FindRoundMemberIdAsync(Guid roundId, string roomCode, Guid participantId, CancellationToken cancellationToken);

    Task<string?> FindColumnLabelAsync(Guid roomId, string columnKey, CancellationToken cancellationToken);
}
