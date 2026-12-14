namespace BrainTab.Categories.Domain.Rounds.Events;

public sealed record RoundReviewStarted(
    Guid RoomId,
    Guid RoundId,
    string CategoryKey,
    DateTimeOffset ReviewStartedAt,
    DateTimeOffset ReviewEndsAt,
    int? RoomVersion = null);
