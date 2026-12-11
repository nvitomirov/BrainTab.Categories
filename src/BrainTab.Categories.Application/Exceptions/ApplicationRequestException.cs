namespace BrainTab.Categories.Application.Exceptions;

public enum ApplicationRequestFailure
{
    Unauthorized,
    NotFound,
    Conflict
}

public sealed class ApplicationRequestException(ApplicationRequestFailure failure, string message)
    : Exception(message)
{
    public ApplicationRequestFailure Failure { get; } = failure;
}
