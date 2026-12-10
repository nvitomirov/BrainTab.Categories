namespace BrainTab.Categories.Domain.Rooms.Events;

public sealed record PlayerJoined(Guid RoomId, Guid MemberId);
