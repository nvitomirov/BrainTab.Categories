namespace BrainTab.Categories.Domain.Rounds.Events;

public sealed record PlayerReady(Guid RoomId, Guid RoundId, Guid MemberId, int RoomVersion);
