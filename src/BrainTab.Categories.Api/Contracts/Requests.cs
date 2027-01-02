using System.Text.Json.Serialization;

namespace BrainTab.Categories.Api.Contracts;

public sealed record ProfileRequest(string Nickname, string? Avatar);
public sealed record ColumnRequest(string Id, string Name);
public sealed record RoomConfigurationRequest(int? PlayerCapacity, int? RoundDurationSeconds, ColumnRequest[]? Columns,
    string? GameLanguage = null, string[]? ExcludedLetters = null, bool PreviewLetters = false);

public interface ICommandRequest
{
    Guid CommandId { get; }
}

public sealed record CreateRoomRequest(
    [property: JsonRequired] Guid CommandId, RoomConfigurationRequest? Configuration,
    bool PronounceableCode = false) : ICommandRequest;
public sealed record LetterPreviewRequest([property: JsonRequired] Guid CommandId, [property: JsonRequired] bool Redraw) : ICommandRequest;
public sealed record CommandRequest([property: JsonRequired] Guid CommandId) : ICommandRequest;
public sealed record SaveAnswerRequest(
    [property: JsonRequired] Guid CommandId, string Answer) : ICommandRequest;
public sealed record VoteRequest(
    [property: JsonRequired] Guid CommandId, bool? Accepted, string? ColumnId) : ICommandRequest;
