namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

internal sealed class RoomCommandReceipt
{
    public Guid ParticipantId { get; init; }
    public required Guid CommandId { get; init; }
    public required string RequestHash { get; init; }
    public required string Result { get; init; }
}
