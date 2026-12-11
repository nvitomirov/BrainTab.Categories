using BrainTab.Categories.Domain.Participants;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace BrainTab.Categories.Infrastructure.Persistence.Configurations;

internal sealed class ParticipantSessionMapping : IEntityTypeConfiguration<ParticipantSession>
{
    public void Configure(EntityTypeBuilder<ParticipantSession> entity)
    {
        entity.ToTable("participant_sessions");
        entity.Property(session => session.Id).HasColumnName("id").ValueGeneratedNever();
        entity.Property(session => session.ParticipantId).HasColumnName("participant_id");
        entity.Property(session => session.TokenHash).HasColumnName("token_hash");
        entity.Property(session => session.ExpiresAt).HasColumnName("expires_at");
        entity.HasOne<Participant>().WithMany().HasForeignKey(session => session.ParticipantId);
        entity.HasIndex(session => session.TokenHash).IsUnique();
    }
}
