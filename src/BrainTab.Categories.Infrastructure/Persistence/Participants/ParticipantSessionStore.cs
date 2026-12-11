using System.Data;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Domain.Participants;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Participants;

public sealed class ParticipantSessionStore(CategoriesDbContext database) : IParticipantSessionStore
{
    public async Task CreateAsync(
        Participant participant, ParticipantSession session, CancellationToken cancellationToken)
    {
        try
        {
            database.Participants.Add(participant);
            database.ParticipantSessions.Add(session);
            await database.SaveChangesAsync(cancellationToken);
        }
        finally
        {
            database.Entry(session).State = EntityState.Detached;
            database.Entry(participant).State = EntityState.Detached;
        }
    }

    public Task<Participant?> FindParticipantAsync(Guid participantId, CancellationToken cancellationToken)
        => database.Participants.AsNoTracking().SingleOrDefaultAsync(participant => participant.Id == participantId, cancellationToken);

    public Task<ParticipantSession?> FindSessionAsync(string tokenHash, CancellationToken cancellationToken)
        => database.ParticipantSessions.AsNoTracking().SingleOrDefaultAsync(session => session.TokenHash == tokenHash, cancellationToken);

    public async Task<ParticipantSession?> UpdateSessionAsync(
        string tokenHash, Func<ParticipantSession, bool> update, CancellationToken cancellationToken)
    {
        await using var transaction = await database.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
        var locked = await database.ParticipantSessions.FromSql($"""
            SELECT id, participant_id, token_hash, expires_at
            FROM participant_sessions
            WHERE token_hash = {tokenHash}
            FOR UPDATE
            """).AsTracking().ToListAsync(cancellationToken);
        var session = locked.SingleOrDefault();
        if (session is null)
        {
            return null;
        }

        try
        {
            if (!update(session))
            {
                return null;
            }

            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return session;
        }
        finally
        {
            // A database rollback does not reset changes tracked by EF Core.
            database.Entry(session).State = EntityState.Detached;
        }
    }
}
