namespace BrainTab.Categories.Domain.Rounds.Events;

public sealed record ResultsReady(Guid RoomId, Guid RoundId, int RoomVersion);
