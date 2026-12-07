namespace BrainTab.Scattegories.Infrastructure.Persistence.Outbox;

public interface IOutboxMessageHandler
{
    string EventType { get; }

    Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken);
}
