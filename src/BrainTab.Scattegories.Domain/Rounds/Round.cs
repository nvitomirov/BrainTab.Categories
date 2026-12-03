namespace BrainTab.Scattegories.Domain.Rounds;

public sealed class Round
{
    private Round(Guid roomId, DateTimeOffset startedAt, DateTimeOffset endsAt)
    {
        RoomId = roomId;
        StartedAt = startedAt;
        EndsAt = endsAt;
    }

    public Guid Id { get; private set; } = Guid.NewGuid();
    public Guid RoomId { get; }
    public DateTimeOffset StartedAt { get; }
    public DateTimeOffset EndsAt { get; }

    public static Round Start(Guid roomId, DateTimeOffset startedAt, TimeSpan roundDuration)
    {
        if (roomId == Guid.Empty)
        {
            throw new ArgumentException("A round must belong to a room.", nameof(roomId));
        }

        ArgumentOutOfRangeException.ThrowIfLessThanOrEqual(roundDuration, TimeSpan.Zero);

        return new Round(roomId, startedAt, startedAt + roundDuration);
    }
}
