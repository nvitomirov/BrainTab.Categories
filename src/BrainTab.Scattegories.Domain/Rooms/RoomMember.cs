namespace BrainTab.Scattegories.Domain.Rooms;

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
}
