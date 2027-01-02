using System.Text.Json;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace BrainTab.Categories.Infrastructure.Persistence.Configurations;

internal sealed class RoundMapping : IEntityTypeConfiguration<Round>
{
    internal const string Number = "Number";

    public void Configure(EntityTypeBuilder<Round> entity)
    {
        entity.ToTable("rounds");
        entity.Property(round => round.Id).HasColumnName("id").ValueGeneratedNever();
        entity.Property(round => round.RoomId).HasColumnName("room_id");
        entity.Property<int>(Number).HasColumnName("round_number");
        entity.Property(round => round.Letter).HasColumnName("letter").IsRequired();
        entity.Property(round => round.DiscardedLetter).HasColumnName("discarded_letter");
        entity.Property(round => round.IsPreviewing).HasColumnName("is_previewing").HasDefaultValue(false);
        entity.Property(round => round.StartedAt)
            .HasColumnName("started_at")
            .HasConversion(timestamp => timestamp.ToUniversalTime(), timestamp => timestamp);
        entity.Property(round => round.EndsAt)
            .HasColumnName("ends_at")
            .HasConversion(timestamp => timestamp.ToUniversalTime(), timestamp => timestamp);
        entity.HasOne<Room>().WithMany().HasForeignKey(round => round.RoomId);
        entity.HasIndex(nameof(Round.RoomId), Number).IsUnique();
        entity.HasIndex(round => new { round.EndsAt, round.Id })
            .HasDatabaseName("ix_rounds_pending_expiration")
            .HasFilter("review IS NULL");
        entity.Property(round => round.ScoredAt).HasColumnName("scored_at");
        entity.HasIndex(round => round.Id).HasDatabaseName("ix_rounds_pending_scores")
            .HasFilter("review_completed_at IS NOT NULL AND scored_at IS NULL");
        entity.Property(round => round.ReviewEndsAt).HasColumnName("review_ends_at");
        entity.Property(round => round.ReviewCompletedAt).HasColumnName("review_completed_at");
        entity.HasIndex(round => new { round.ReviewEndsAt, round.Id })
            .HasDatabaseName("ix_rounds_pending_review")
            .HasFilter("review_ends_at IS NOT NULL");
        entity.Property<long>("ReviewDurationTicks")
            .HasColumnName("review_duration_ticks")
            .HasDefaultValue(RoomConfiguration.DefaultReviewDurationPerCategory.Ticks);
        entity.Property<RoundReviewStarted?>("_review")
            .HasColumnName("review")
            .HasColumnType("jsonb")
            .HasConversion(
                review => JsonSerializer.Serialize(review, JsonSerializerOptions.Web),
                json => JsonSerializer.Deserialize<RoundReviewStarted>(json, JsonSerializerOptions.Web));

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
            submission.Property(item => item.ReadyForNext).HasColumnName("ready_for_next").HasDefaultValue(false);
            submission.WithOwner().HasForeignKey("RoundId");
            submission.Property<Guid>("RoundId").HasColumnName("round_id");
            submission.Property(item => item.MemberId).HasColumnName("member_id").ValueGeneratedNever();
            submission.HasKey("RoundId", nameof(RoundSubmission.MemberId));
            submission.Property(item => item.Answers)
                .HasColumnName("answers")
                .HasColumnType("jsonb")
                .HasDefaultValueSql("'[]'::jsonb")
                .HasConversion(
                    answers => JsonSerializer.Serialize(answers, JsonSerializerOptions.Web),
                    json => Array.AsReadOnly(JsonSerializer.Deserialize<RoundAnswer[]>(json, JsonSerializerOptions.Web)!),
                    new ValueComparer<IReadOnlyList<RoundAnswer>>(
                        (left, right) => left!.SequenceEqual(right!),
                        answers => answers.Aggregate(0, (hash, answer) => HashCode.Combine(hash, answer)),
                        answers => answers));
            submission.Property(item => item.SubmittedAt)
                .HasColumnName("submitted_at")
                .HasConversion(timestamp => timestamp!.Value.ToUniversalTime(), timestamp => timestamp);
        });
        entity.Navigation(round => round.Submissions).HasField("_submissions").UsePropertyAccessMode(PropertyAccessMode.Field);

        entity.OwnsMany(round => round.Votes, vote =>
        {
            vote.ToTable("round_votes");
            vote.WithOwner().HasForeignKey("RoundId");
            vote.Property<Guid>("RoundId").HasColumnName("round_id");
            vote.Property(item => item.CategoryKey).HasColumnName("category_key");
            vote.Property(item => item.AuthorId).HasColumnName("author_id");
            vote.Property(item => item.VoterId).HasColumnName("voter_id");
            vote.Property(item => item.IsRejection).HasColumnName("is_rejection");
            vote.HasKey("RoundId", nameof(RoundVote.CategoryKey), nameof(RoundVote.AuthorId), nameof(RoundVote.VoterId));
        });
        entity.Navigation(round => round.Votes).HasField("_votes").UsePropertyAccessMode(PropertyAccessMode.Field);
    }
}
