namespace BrainTab.Categories.Domain.Rounds.Scoring;

public enum ScoreReason : short { Empty, Rejected, Duplicate, Unique }

public sealed record AnswerScore(string ColumnId, string Answer, int Points, ScoreReason Reason,
    int RejectionVotes, int EligibleVoters, string? Example = null);

public sealed record PlayerScore(Guid MemberId, int Total, int Rank, AnswerScore[] Cells);

public sealed record RoundScore(PlayerScore[] Players);
