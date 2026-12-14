namespace BrainTab.Categories.Domain.Rounds.Events;

public sealed record AnswersSubmitted(Guid RoomId, Guid RoundId, Guid MemberId, int RoomVersion);
