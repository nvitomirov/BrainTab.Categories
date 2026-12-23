using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Application.Rounds.Commands.ExpireRound;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public static class RoundExpirationServiceCollectionExtensions
{
    public static IServiceCollection AddRoundExpiration(this IServiceCollection services)
    {
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddSingleton<WorkerHealthTracker>();
        services.TryAddScoped<IRoundStore, RoundStore>();
        services.TryAddScoped<ExpireRoundHandler>();
        services.AddHostedService<RoundExpirationWorker>();
        return services;
    }
}
