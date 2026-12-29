using BrainTab.Categories.Infrastructure.Persistence.Outbox.Handlers;
using BrainTab.Categories.Infrastructure.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BrainTab.Categories.Infrastructure.Persistence.Outbox;

public static class OutboxServiceCollectionExtensions
{
    public static IServiceCollection AddOutboxProcessing(this IServiceCollection services)
        => services.AddOutboxProcessing<GameStartedOutboxHandler>();

    public static IServiceCollection AddOutboxProcessing<THandler>(this IServiceCollection services)
        where THandler : class, IOutboxMessageHandler
    {
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddSingleton<WorkerHealthTracker>();
        services.TryAddEnumerable(ServiceDescriptor.Scoped<IOutboxMessageHandler, THandler>());
        services.TryAddScoped<OutboxDispatcher>();
        services.AddHostedService<OutboxBacklogWorker>();
        services.AddHostedService<OutboxWorker>();
        return services;
    }
}
