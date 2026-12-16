namespace BrainTab.Categories.Domain.Rounds.Events;

public sealed record RoundReviewCompleted(Guid RoomId, Guid RoundId, int RoomVersion);
