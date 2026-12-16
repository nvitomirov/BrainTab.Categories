using BrainTab.Categories.Domain.Rooms;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace BrainTab.Categories.Infrastructure.Persistence.Configurations;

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
        entity.Property(m => m.Status).HasColumnName("status");
        entity.Property(m => m.LeftAt).HasColumnName("left_at");
        entity.Property(m => m.DisconnectedAt).HasColumnName("disconnected_at");
        entity.Property(m => m.ReconnectDeadline).HasColumnName("reconnect_deadline");
        entity.Property(m => m.ReadyForNext).HasColumnName("ready_for_next");
        entity.HasIndex(m => m.ReconnectDeadline);
        entity.HasIndex("RoomId", nameof(RoomMember.ParticipantId)).IsUnique().HasFilter("left_at IS NULL");
    }
}
