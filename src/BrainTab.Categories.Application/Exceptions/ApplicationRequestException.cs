namespace BrainTab.Categories.Application.Exceptions;

public enum ApplicationRequestFailure
{
    Unauthorized,
    NotFound,
    Conflict,
    Invalid,
    Forbidden
}

// Use a fixed, client-safe message at the translation boundary.
public sealed class ApplicationRequestException(ApplicationRequestFailure failure, string publicMessage)
    : Exception(publicMessage)
{
    public ApplicationRequestFailure Failure { get; } = failure;
    public string PublicMessage { get; } = publicMessage;
}
