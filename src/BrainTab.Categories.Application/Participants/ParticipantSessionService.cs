using System.Security.Cryptography;
using System.Text;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Domain.Participants;

namespace BrainTab.Categories.Application.Participants;

public sealed class ParticipantSessionService(
    IParticipantSessionStore store, ICurrentParticipant currentParticipant, TimeProvider clock)
{
    private const int TokenBytes = 32;
    private static readonly TimeSpan SessionLifetime = TimeSpan.FromDays(7);

    public async Task<ProfileCreation> CreateProfileAsync(
        string nickname, string? avatar, CancellationToken cancellationToken)
    {
        if (currentParticipant.Id is Guid participantId
            && await store.FindParticipantAsync(participantId, cancellationToken) is { } existing)
        {
            return new ProfileCreation(existing, null);
        }

        var participant = Participant.Create(nickname.Trim(), avatar);
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(TokenBytes));
        var expiresAt = clock.GetUtcNow() + SessionLifetime;
        var session = new ParticipantSession(participant.Id, Hash(token), expiresAt);
        await store.CreateAsync(participant, session, cancellationToken);
        return new ProfileCreation(participant, new SessionCookie(token, expiresAt));
    }

    public Task<Participant?> GetProfileAsync(CancellationToken cancellationToken)
        => currentParticipant.Id is Guid participantId
            ? store.FindParticipantAsync(participantId, cancellationToken)
            : Task.FromResult<Participant?>(null);

    public async Task<(Guid ParticipantId, DateTimeOffset ExpiresAt)?> AuthenticateAsync(
        string token, CancellationToken cancellationToken)
    {
        if (!HasTokenFormat(token))
        {
            return null;
        }

        var session = await store.FindSessionAsync(Hash(token), cancellationToken);
        return session is not null && session.ExpiresAt > clock.GetUtcNow()
            ? (session.ParticipantId, session.ExpiresAt)
            : null;
    }

    public async Task<SessionRenewal?> RenewAsync(string? token, CancellationToken cancellationToken)
    {
        if (token is null || !HasTokenFormat(token))
        {
            return null;
        }

        var session = await store.UpdateSessionAsync(Hash(token),
            session => session.TryRenew(clock.GetUtcNow(), SessionLifetime), cancellationToken);
        if (session is null)
        {
            return null;
        }

        var participant = await store.FindParticipantAsync(session.ParticipantId, cancellationToken);
        return participant is null ? null : new SessionRenewal(participant, new SessionCookie(token, session.ExpiresAt));
    }

    private static bool HasTokenFormat(string token) => token.Length == TokenBytes * 2 && token.All(Uri.IsHexDigit);

    private static string Hash(string token)
        => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}
