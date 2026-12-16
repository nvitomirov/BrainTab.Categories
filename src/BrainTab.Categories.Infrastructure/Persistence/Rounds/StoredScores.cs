using System.ComponentModel.DataAnnotations.Schema;
using BrainTab.Categories.Domain.Rounds.Scoring;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

[Table("round_player_results"), PrimaryKey(nameof(RoundId), nameof(MemberId))]
internal sealed record StoredPlayerScore(
    [property: Column("round_id")] Guid RoundId,
    [property: Column("member_id")] Guid MemberId,
    [property: Column("total_score")] int Total,
    [property: Column("rank")] int Rank,
    [property: Column("calculated_at")] DateTimeOffset CalculatedAt);

[Table("round_answer_results"), PrimaryKey(nameof(RoundId), nameof(MemberId), nameof(ColumnId))]
internal sealed record StoredAnswerScore(
    [property: Column("round_id")] Guid RoundId,
    [property: Column("member_id")] Guid MemberId,
    [property: Column("category_key")] string ColumnId,
    [property: Column("answer")] string Answer,
    [property: Column("points")] short Points,
    [property: Column("reason")] ScoreReason Reason,
    [property: Column("rejection_votes")] short RejectionVotes,
    [property: Column("eligible_voters")] short EligibleVoters);
