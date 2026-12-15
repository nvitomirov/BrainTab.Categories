namespace BrainTab.Categories.Domain.Rounds.Events;

public sealed record RoundStarted(Guid RoomId, Guid RoundId, int RoomVersion);
