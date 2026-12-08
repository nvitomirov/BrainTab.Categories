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
        entity.Property<long>("ReviewDurationTicks")
            .HasColumnName("review_duration_ticks")
            .HasDefaultValue(RoomConfiguration.DefaultReviewDurationPerCategory.Ticks);

        entity.OwnsMany(round => round.Categories, category =>
        {
            category.ToTable("round_categories");
            category.WithOwner().HasForeignKey("RoundId");
            category.Property<Guid>("RoundId").HasColumnName("round_id");
            category.Property(item => item.Position).HasColumnName("position").ValueGeneratedNever();
            category.Property(item => item.Key).HasColumnName("category_key");
            category.HasKey("RoundId", nameof(RoundCategory.Position));
        });
        entity.Navigation(round => round.Categories).HasField("_categories").UsePropertyAccessMode(PropertyAccessMode.Field);

        entity.OwnsMany(round => round.Submissions, submission =>
        {
            submission.ToTable("round_submissions");
            submission.WithOwner().HasForeignKey("RoundId");
            submission.Property<Guid>("RoundId").HasColumnName("round_id");
            submission.Property(item => item.MemberId).HasColumnName("member_id").ValueGeneratedNever();
            submission.HasKey("RoundId", nameof(RoundSubmission.MemberId));
            submission.Ignore(item => item.Answers);
            submission.Ignore(item => item.SubmittedAt);
        });
        entity.Navigation(round => round.Submissions).HasField("_submissions").UsePropertyAccessMode(PropertyAccessMode.Field);
    }
}
