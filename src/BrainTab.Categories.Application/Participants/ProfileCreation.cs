using BrainTab.Categories.Domain.Participants;

namespace BrainTab.Categories.Application.Participants;

public sealed record ProfileCreation(Participant Participant, SessionCookie? Cookie);

public sealed record SessionRenewal(Participant Participant, SessionCookie Cookie);

public sealed class SessionCookie(string token, DateTimeOffset expiresAt)
{
    public string Token { get; } = token;
    public DateTimeOffset ExpiresAt { get; } = expiresAt;
}
