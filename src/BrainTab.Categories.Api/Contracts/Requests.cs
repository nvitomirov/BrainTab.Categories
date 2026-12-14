namespace BrainTab.Categories.Api.Contracts;

public sealed record ProfileRequest(string Nickname, string? Avatar);
public sealed record ColumnRequest(string Id, string Name);
public sealed record RoomConfigurationRequest(int? PlayerCapacity, int? RoundDurationSeconds, ColumnRequest[]? Columns);
public sealed record CreateRoomRequest(string? CommandId, RoomConfigurationRequest? Configuration);
public sealed record CommandRequest(string? CommandId);
public sealed record SaveAnswerRequest(string? CommandId, string Answer);
public sealed record VoteRequest(string? CommandId, bool? Accepted, string? ColumnId);
