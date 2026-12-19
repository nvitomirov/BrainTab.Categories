using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Rounds.Commands.CastRoundVote;
using BrainTab.Categories.Application.Rounds.Commands.SubmitReviewVote;
using BrainTab.Categories.Application.Rounds.Queries.GetCurrentReview;
using BrainTab.Categories.Application.Rounds.Reviews;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public static class RoundReviewServiceCollectionExtensions
{
    public static IServiceCollection AddRoundReviews(this IServiceCollection services)
    {
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddScoped<IRoundStore, RoundStore>();
        services.TryAddScoped<IRoundVoteStore, RoundStore>();
        services.TryAddScoped<IRoundReviewReader, RoundStore>();
        services.TryAddScoped<IReviewRoomLookup, ReviewRoomLookup>();
        services.TryAddScoped<CastRoundVoteHandler>();
        services.TryAddScoped<ReviewMembership>();
        services.TryAddScoped<GetCurrentReviewHandler>();
        services.TryAddScoped<SubmitReviewVoteHandler>();
        return services;
    }
}
