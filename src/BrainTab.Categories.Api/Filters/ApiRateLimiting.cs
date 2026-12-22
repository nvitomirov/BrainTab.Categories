using System.Globalization;
using System.Security.Claims;
using System.Threading.RateLimiting;
using BrainTab.Categories.Api.Observability.Logging;
using Microsoft.AspNetCore.RateLimiting;

namespace BrainTab.Categories.Api.Filters;

internal static class ApiRateLimiting
{
    internal const string PolicyName = "game-commands";
    internal const string ErrorCode = "RATE_LIMITED";
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(1);

    internal static IServiceCollection AddGameCommandRateLimiting(
        this IServiceCollection services, IConfiguration configuration)
    {
        services.AddRateLimiter(options =>
        {
            options.AddPolicy(PolicyName, context =>
            {
                var command = context.GetEndpoint()?.Metadata.GetMetadata<CommandMetadata>()?.Name;
                var participant = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
                if (command is null || string.IsNullOrWhiteSpace(participant))
                    return RateLimitPartition.GetNoLimiter("unlimited");

                return RateLimitPartition.GetFixedWindowLimiter(
                    $"{participant}:{command}",
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = PermitLimit(configuration, command.Value),
                        Window = Window,
                        QueueLimit = 0,
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        AutoReplenishment = true
                    });
            });
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = async (context, cancellationToken) =>
            {
                var delay = context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter)
                    ? retryAfter : Window;
                var seconds = Math.Max(1, (int)Math.Ceiling(delay.TotalSeconds));
                context.HttpContext.Response.Headers.RetryAfter = seconds.ToString(CultureInfo.InvariantCulture);
                await context.HttpContext.Response.WriteAsJsonAsync(new
                {
                    code = ErrorCode,
                    error = "Too many requests. Try again later."
                }, cancellationToken);
            };
        });
        return services;
    }

    private static int PermitLimit(IConfiguration configuration, GameCommand command)
    {
        var fallback = command switch
        {
            GameCommand.CreateRoom => 5,
            GameCommand.JoinRoom => 10,
            GameCommand.SaveAnswer => 120,
            _ => 30
        };
        var configured = configuration.GetValue<int?>($"ApiRateLimits:{command}");
        return configured is > 0 and <= 10_000 ? configured.Value : fallback;
    }
}
