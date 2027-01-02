namespace BrainTab.Categories.Api.Contracts;

public sealed record RoomSnapshot(
    string RoomId, string RoomCode, string InvitationPath, int StateVersion, GamePhase Phase,
    string CurrentPlayerId, string HostPlayerId, RoomSettings Configuration,
    MemberSnapshot[] Members, RoundSnapshot? Round, bool Mock = false, StandingSnapshot[]? Standings = null);

public sealed record StandingSnapshot(string PlayerId, string Nickname, int Total, int Rank);

public sealed record RoomSettings(
    int PlayerCapacity, int RoundDurationSeconds, int ReviewDurationSeconds, ColumnRequest[] Columns,
    string GameLanguage, string[]? Alphabet);

public sealed record MemberSnapshot(string PlayerId, string Nickname, string? Avatar, bool IsHost, bool IsActive,
    bool SubmittedRound = false, bool ReadyForNext = false, string Status = "connected", DateTimeOffset? ReconnectDeadline = null);

public sealed record RoundSnapshot(
    string RoundId, int Number, string Letter, DateTimeOffset StartedAt, DateTimeOffset EndsAt,
    string? ActiveColumnId, DateTimeOffset? ReviewEndsAt, SavedAnswer[]? MyAnswers,
    ReviewSnapshot? Review, RoundResults? Results, DateTimeOffset? SubmittedAt = null, bool WaitingForNext = false, bool CanRedraw = false);

public sealed record SavedAnswer(string ColumnId, string Answer, bool Saved);

public sealed record RoundResults(
    string RoomCode, string RoundId, int StateVersion, GamePhase Phase, string Letter,
    PlayerResult[] Players, bool Mock = false);

public sealed record PlayerResult(string PlayerId, string Nickname, int Total, int Rank, ScoreCell[] Cells);

public sealed record ScoreCell(
    string ColumnId, string Answer, int Points, string Reason, int RejectionVotes, int EligibleVoters,
    string? Example = null);
