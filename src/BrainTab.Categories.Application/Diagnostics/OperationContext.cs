namespace BrainTab.Categories.Application.Diagnostics;

// Scoped to one operation. Only values resolved from trusted game state belong here.
public sealed class OperationContext
{
    public Guid? RoomId { get; private set; }
    public Guid? RoundId { get; private set; }
    public bool? Replayed { get; private set; }

    public void Identify(Guid roomId, Guid? roundId = null)
    {
        if (roomId == Guid.Empty || RoomId is not null && RoomId != roomId)
            return;

        RoomId = roomId;
        if (roundId.HasValue)
            IdentifyRound(roundId.Value);
    }

    public void IdentifyRound(Guid roundId)
    {
        if (roundId != Guid.Empty)
            RoundId ??= roundId;
    }

    public void RecordReceipt(bool replayed) => Replayed ??= replayed;
}
