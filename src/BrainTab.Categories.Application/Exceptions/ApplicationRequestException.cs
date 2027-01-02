namespace BrainTab.Categories.Application.Exceptions;

public enum ApplicationRequestFailure
{
    Unauthorized,
    NotFound,
    Conflict,
    Invalid,
    Forbidden
}

public static class ApplicationErrorCodes
{
    public const string InvalidCode = "INVALID_CODE";
    public const string InvalidRequest = "INVALID_REQUEST";
    public const string InvalidRoomConfiguration = "INVALID_ROOM_CONFIGURATION";
    public const string AnswerTooLong = "ANSWER_TOO_LONG";
    public const string ColumnIdTooLong = "COLUMN_ID_TOO_LONG";
    public const string RoomFull = "ROOM_FULL";
    public const string GameStarted = "GAME_STARTED";
    public const string Unauthorized = "UNAUTHORIZED";
    public const string Forbidden = "FORBIDDEN";
    public const string NotFound = "NOT_FOUND";
    public const string Conflict = "CONFLICT";
}

// Use a fixed, client-safe message and code at the translation boundary.
public sealed class ApplicationRequestException(
    ApplicationRequestFailure failure, string publicMessage, string? code = null) : Exception(publicMessage)
{
    public ApplicationRequestFailure Failure { get; } = failure;
    public string PublicMessage { get; } = publicMessage;
    public string Code { get; } = code ?? failure switch
    {
        ApplicationRequestFailure.Unauthorized => ApplicationErrorCodes.Unauthorized,
        ApplicationRequestFailure.NotFound => ApplicationErrorCodes.NotFound,
        ApplicationRequestFailure.Conflict => ApplicationErrorCodes.Conflict,
        ApplicationRequestFailure.Forbidden => ApplicationErrorCodes.Forbidden,
        _ => ApplicationErrorCodes.InvalidRequest
    };
}
