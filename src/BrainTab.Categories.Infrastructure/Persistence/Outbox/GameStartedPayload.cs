namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

internal sealed record GameStartedPayload(Guid RoomId, Guid RoundId, int? RoomVersion = null);
