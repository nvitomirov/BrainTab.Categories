namespace BrainTab.Categories.Api.Contracts;

public sealed record SubmitAnswersResponse(Guid CommandId, string RoomCode, Guid RoundId, bool Submitted,
    DateTimeOffset SubmittedAt, bool IsFirstSubmission, GamePhase Phase, int StateVersion, bool Mock = false);

public sealed record RoomCommandResponse(Guid CommandId, RoomSnapshot Snapshot, bool Mock = false);

public sealed record SaveAnswerResponse(Guid CommandId, string RoomCode, Guid RoundId, string ColumnId,
    Guid PlayerId, string Answer, DateTimeOffset SavedAt, int StateVersion, bool Mock = false);
