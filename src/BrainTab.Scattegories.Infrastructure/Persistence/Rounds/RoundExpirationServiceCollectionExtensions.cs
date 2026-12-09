using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Application.Rounds.Commands.ExpireRound;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Rounds;

public static class RoundExpirationServiceCollectionExtensions
{
    public static IServiceCollection AddRoundExpiration(this IServiceCollection services)
    {
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddScoped<IRoundStore, RoundStore>();
        services.TryAddScoped<ExpireRoundHandler>();
        services.AddHostedService<RoundExpirationWorker>();
        return services;
    }
}
