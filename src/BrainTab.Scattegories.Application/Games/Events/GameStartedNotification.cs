namespace BrainTab.Scattegories.Application.Games.Events;

public sealed record GameStartedNotification(Guid EventId, Guid RoomId, Guid RoundId);
