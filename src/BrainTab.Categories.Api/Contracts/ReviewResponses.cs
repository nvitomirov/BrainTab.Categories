namespace BrainTab.Categories.Api.Contracts;

public sealed record ReviewSnapshot(
    string RoomCode, string RoundId, int StateVersion, GamePhase Phase, ColumnRequest Column,
    DateTimeOffset EndsAt, ReviewAnswer[] Answers, bool Mock = false);

public sealed record ReviewAnswer(string AnswerId, string AuthorId, string? AuthorNickname, string Text, bool CanVote, bool? MyVote = null);
