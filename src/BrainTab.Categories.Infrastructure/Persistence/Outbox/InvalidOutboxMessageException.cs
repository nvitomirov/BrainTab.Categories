namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

public sealed class InvalidOutboxMessageException(string message, Exception? innerException = null)
    : Exception(message, innerException);
