namespace BrainTab.Scattegories.Api;

public sealed record RoomSnapshot(
    string RoomId, string RoomCode, string InvitationPath, int StateVersion, string Phase,
    string CurrentPlayerId, string HostPlayerId, RoomSettings Configuration,
    MemberSnapshot[] Members, RoundSnapshot? Round, bool Mock = true);

public sealed record RoomSettings(
    int PlayerCapacity, int RoundDurationSeconds, int ReviewDurationSeconds, ColumnRequest[] Columns);

public sealed record MemberSnapshot(string PlayerId, string Nickname, string Avatar, bool IsHost, bool IsActive);

public sealed record RoundSnapshot(
    string RoundId, int Number, string Letter, DateTimeOffset StartedAt, DateTimeOffset EndsAt,
    string? ActiveColumnId, DateTimeOffset? ReviewEndsAt, SavedAnswer[]? MyAnswers,
    ReviewSnapshot? Review, RoundResults? Results);

public sealed record SavedAnswer(string ColumnId, string Answer, bool Saved);

public sealed record ReviewSnapshot(
    string RoomCode, string RoundId, int StateVersion, string Phase, ColumnRequest Column,
    DateTimeOffset EndsAt, ReviewAnswer[] Answers, bool Mock = true);

public sealed record ReviewAnswer(string AnswerId, string AuthorId, string AuthorNickname, string Text, bool CanVote);

public sealed record RoundResults(
    string RoomCode, string RoundId, int StateVersion, string Phase, string Letter,
    PlayerResult[] Players, bool Mock = true);

public sealed record PlayerResult(string PlayerId, string Nickname, int Total, int Rank, ScoreCell[] Cells);

public sealed record ScoreCell(
    string ColumnId, string Answer, int Points, string Reason, int RejectionVotes, int EligibleVoters,
    string? Example = null);
