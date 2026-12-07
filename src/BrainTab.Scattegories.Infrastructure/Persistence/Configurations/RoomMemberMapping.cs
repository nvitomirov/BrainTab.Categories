using BrainTab.Scattegories.Domain.Rooms;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Configurations;

internal sealed class RoomMemberMapping : IEntityTypeConfiguration<RoomMember>
{
    internal const string Position = "Position";

    public void Configure(EntityTypeBuilder<RoomMember> entity)
    {
        entity.ToTable("room_members");
        entity.Property(member => member.Id).HasColumnName("id").ValueGeneratedNever();
        entity.Property(member => member.ParticipantId).HasColumnName("participant_id");
        entity.Property<Guid>("RoomId").HasColumnName("room_id");
        entity.Property<int>(Position).HasColumnName("position");
        entity.HasIndex("RoomId", nameof(RoomMember.ParticipantId)).IsUnique();
    }
}
