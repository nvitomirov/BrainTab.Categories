namespace BrainTab.Scattegories.Infrastructure.Persistence.Outbox;

internal sealed class InvalidOutboxMessageException(string message, Exception? innerException = null)
    : Exception(message, innerException);
