using BrainTab.Categories.Application.Games.Events;

namespace BrainTab.Categories.Application.Abstractions;

public interface IGameStartedPublisher
{
    Task PublishAsync(GameStartedNotification notification, CancellationToken cancellationToken = default);
}
