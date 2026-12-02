namespace BrainTab.Scattegories.Domain.Rooms.Events;

public sealed record PlayerJoined(Guid RoomId, Guid MemberId);
