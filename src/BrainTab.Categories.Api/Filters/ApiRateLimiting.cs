using System.Globalization;
using System.Security.Claims;
using BrainTab.Categories.Api.Observability.Logging;

namespace BrainTab.Categories.Api.Filters;

internal sealed class GameCommandRateLimiter
{
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan PartitionLifetime = TimeSpan.FromMinutes(2);
    private readonly Dictionary<PartitionKey, Counter> _partitions = [];
    private readonly object _gate = new();
    private readonly IConfiguration _configuration;
    private readonly TimeProvider _clock;
    private readonly int _maximumPartitions;

    internal GameCommandRateLimiter(IConfiguration configuration, TimeProvider clock)
    {
        _configuration = configuration;
        _clock = clock;
        _maximumPartitions = configuration.GetValue<int?>("ApiRateLimits:MaxPartitions") is > 0 and <= 100_000
            ? configuration.GetValue<int>("ApiRateLimits:MaxPartitions")
            : 4096;
    }

    internal int ActivePartitionCount
    {
        get { lock (_gate) return _partitions.Count; }
    }

    internal bool TryAcquire(Guid participant, GameCommand command, out TimeSpan retryAfter)
    {
        var now = _clock.GetUtcNow();
        var key = new PartitionKey(participant, command);
        lock (_gate)
        {
            if (!_partitions.TryGetValue(key, out var counter))
            {
                RemoveExpired(now);
                while (_partitions.Count >= _maximumPartitions)
                {
                    var oldest = _partitions.MinBy(pair => pair.Value.LastSeen).Key;
                    _partitions.Remove(oldest);
                }

                counter = new Counter(now);
                _partitions.Add(key, counter);
            }

            if (now - counter.WindowStarted >= Window)
            {
                counter.WindowStarted = now;
                counter.Count = 0;
            }

            counter.LastSeen = now;
            var limit = PermitLimit(command);
            if (counter.Count >= limit)
            {
                retryAfter = Window - (now - counter.WindowStarted);
                if (retryAfter <= TimeSpan.Zero) retryAfter = TimeSpan.FromSeconds(1);
                return false;
            }

            counter.Count++;
            retryAfter = TimeSpan.Zero;
            return true;
        }
    }

    private void RemoveExpired(DateTimeOffset now)
    {
        foreach (var key in _partitions.Where(pair => now - pair.Value.LastSeen >= PartitionLifetime)
                     .Select(pair => pair.Key).ToArray())
            _partitions.Remove(key);
    }

    private int PermitLimit(GameCommand command)
    {
        var fallback = command switch
        {
            GameCommand.CreateRoom => 5,
            GameCommand.JoinRoom => 10,
            GameCommand.SaveAnswer => 120,
            _ => 30
        };
        var configured = _configuration.GetValue<int?>($"ApiRateLimits:{command}");
        return configured is > 0 and <= 10_000 ? configured.Value : fallback;
    }

    private readonly record struct PartitionKey(Guid Participant, GameCommand Command);

    private sealed class Counter(DateTimeOffset now)
    {
        internal DateTimeOffset WindowStarted { get; set; } = now;
        internal DateTimeOffset LastSeen { get; set; } = now;
        internal int Count { get; set; }
    }
}

internal sealed class CommandRateLimitFilter(GameCommandRateLimiter limiter) : IEndpointFilter
{
    internal const string ErrorCode = "RATE_LIMITED";

    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var command = context.HttpContext.GetEndpoint()?.Metadata.GetMetadata<CommandMetadata>()?.Name;
        var claim = context.HttpContext.User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (command is null || !Guid.TryParse(claim, out var participant) ||
            limiter.TryAcquire(participant, command.Value, out var retryAfter))
            return await next(context);

        var seconds = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
        context.HttpContext.Response.Headers.RetryAfter = seconds.ToString(CultureInfo.InvariantCulture);
        return Results.Json(new
        {
            code = ErrorCode,
            error = "Too many requests. Try again later."
        }, statusCode: StatusCodes.Status429TooManyRequests);
    }
}

internal static class ApiRateLimiting
{
    internal static IServiceCollection AddGameCommandRateLimiting(
        this IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton(serviceProvider => new GameCommandRateLimiter(
            configuration, serviceProvider.GetService<TimeProvider>() ?? TimeProvider.System));
        services.AddScoped<CommandRateLimitFilter>();
        return services;
    }
}
