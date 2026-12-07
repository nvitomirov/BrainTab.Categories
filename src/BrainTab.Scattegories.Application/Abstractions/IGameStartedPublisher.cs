using BrainTab.Scattegories.Application.Games.Events;

namespace BrainTab.Scattegories.Application.Abstractions;

public interface IGameStartedPublisher
{
    Task PublishAsync(GameStartedNotification notification, CancellationToken cancellationToken = default);
}
