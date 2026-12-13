namespace BrainTab.Categories.Application.Games.Events;

public sealed record GameStartedNotification(Guid EventId, Guid RoomId, Guid RoundId, int? RoomVersion = null);
