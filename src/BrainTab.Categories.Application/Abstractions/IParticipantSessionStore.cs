using BrainTab.Categories.Domain.Participants;

namespace BrainTab.Categories.Application.Abstractions;

public interface IParticipantSessionStore
{
    Task CreateAsync(Participant participant, ParticipantSession session, CancellationToken cancellationToken);

    Task<Participant?> FindParticipantAsync(Guid participantId, CancellationToken cancellationToken);

    Task<ParticipantSession?> FindSessionAsync(string tokenHash, CancellationToken cancellationToken);

    Task<ParticipantSession?> UpdateSessionAsync(
        string tokenHash, Func<ParticipantSession, bool> update, CancellationToken cancellationToken);
}
