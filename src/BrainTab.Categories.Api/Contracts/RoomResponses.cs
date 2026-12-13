namespace BrainTab.Categories.Api.Contracts;

public sealed record RoomCommandResponse(string? CommandId, RoomSnapshot Snapshot, bool Mock = false);

public sealed record SaveAnswerResponse(string? CommandId, string RoomCode, Guid RoundId, string ColumnId,
    Guid PlayerId, string Answer, DateTimeOffset SavedAt, int StateVersion, bool Mock = false);
