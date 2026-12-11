namespace BrainTab.Categories.Domain.Participants;

public sealed class Participant
{
    private Participant(string nickname, string? avatarKey)
    {
        Nickname = nickname;
        AvatarKey = avatarKey;
    }

    public Guid Id { get; private set; } = Guid.NewGuid();
    public string Nickname { get; }
    public string? AvatarKey { get; }

    public static Participant Create(string nickname, string? avatarKey = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(nickname);

        return new Participant(nickname, avatarKey);
    }
}
