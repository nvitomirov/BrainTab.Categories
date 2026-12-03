using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Configurations;

internal sealed class RoundMapping : IEntityTypeConfiguration<Round>
{
    internal const string Number = "Number";

    public void Configure(EntityTypeBuilder<Round> entity)
    {
        entity.ToTable("rounds");
        entity.Property(round => round.Id).HasColumnName("id").ValueGeneratedNever();
        entity.Property(round => round.RoomId).HasColumnName("room_id");
        entity.Property<int>(Number).HasColumnName("round_number");
        entity.Property(round => round.StartedAt)
            .HasColumnName("started_at")
            .HasConversion(timestamp => timestamp.ToUniversalTime(), timestamp => timestamp);
        entity.Property(round => round.EndsAt)
            .HasColumnName("ends_at")
            .HasConversion(timestamp => timestamp.ToUniversalTime(), timestamp => timestamp);
        entity.HasOne<Room>().WithMany().HasForeignKey(round => round.RoomId);
        entity.HasIndex(nameof(Round.RoomId), Number).IsUnique();
    }
}
