using BrainTab.Categories.Domain.Participants;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace BrainTab.Categories.Infrastructure.Persistence.Configurations;

internal sealed class ParticipantMapping : IEntityTypeConfiguration<Participant>
{
    public void Configure(EntityTypeBuilder<Participant> entity)
    {
        entity.ToTable("participants");
        entity.Property(participant => participant.Id).HasColumnName("id").ValueGeneratedNever();
        entity.Property(participant => participant.Nickname).HasColumnName("nickname");
        entity.Property(participant => participant.AvatarKey).HasColumnName("avatar_key");
    }
}
