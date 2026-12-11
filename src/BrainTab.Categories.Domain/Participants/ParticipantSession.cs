namespace BrainTab.Categories.Domain.Participants;

public sealed class ParticipantSession(Guid participantId, string tokenHash, DateTimeOffset expiresAt)
{
    public Guid Id { get; private set; } = Guid.NewGuid();
    public Guid ParticipantId { get; } = participantId;
    public string TokenHash { get; } = tokenHash;
    public DateTimeOffset ExpiresAt { get; private set; } = expiresAt;

    public bool TryRenew(DateTimeOffset now, TimeSpan lifetime)
    {
        if (now >= ExpiresAt)
        {
            return false;
        }

        var renewedExpiration = now + lifetime;
        if (renewedExpiration > ExpiresAt)
        {
            ExpiresAt = renewedExpiration;
        }

        return true;
    }
}
