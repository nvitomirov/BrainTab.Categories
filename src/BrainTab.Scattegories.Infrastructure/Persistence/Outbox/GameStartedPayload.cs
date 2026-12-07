namespace BrainTab.Scattegories.Infrastructure.Persistence.Outbox;

internal sealed record GameStartedPayload(Guid RoomId, Guid RoundId);
