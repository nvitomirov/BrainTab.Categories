namespace BrainTab.Categories.Domain.Rooms;

public enum RoomMemberStatus : short { Connected, Disconnected, Left }

public sealed class RoomMember
{
    internal RoomMember(Guid participantId)
    {
        if (participantId == Guid.Empty)
        {
            throw new ArgumentException("A room member must have a participant ID.", nameof(participantId));
        }

        ParticipantId = participantId;
    }

    public Guid Id { get; private set; } = Guid.NewGuid();
    public Guid ParticipantId { get; }
    public RoomMemberStatus Status { get; private set; }
    public DateTimeOffset? DisconnectedAt { get; private set; }
    public DateTimeOffset? ReconnectDeadline { get; private set; }
    public DateTimeOffset? LeftAt { get; private set; }
    public bool ReadyForNext { get; private set; }

    public void SetReady(bool ready) => ReadyForNext = ready;

    public void Disconnect(DateTimeOffset now, TimeSpan grace)
    {
        if (Status != RoomMemberStatus.Connected) return;
        Status = RoomMemberStatus.Disconnected;
        DisconnectedAt = now;
        ReconnectDeadline = now + grace;
    }

    public void Reconnect(DateTimeOffset now)
    {
        if (LeftAt.HasValue || now >= ReconnectDeadline)
            throw new InvalidOperationException("Membership expired.");
        Status = RoomMemberStatus.Connected;
        DisconnectedAt = ReconnectDeadline = null;
    }

    internal void Leave(DateTimeOffset now)
    {
        Status = RoomMemberStatus.Left;
        LeftAt = now;
        ReconnectDeadline = null;
        ReadyForNext = false;
    }
}
