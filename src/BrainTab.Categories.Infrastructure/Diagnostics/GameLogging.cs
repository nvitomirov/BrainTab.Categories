using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Diagnostics;

public static class GameLogging
{
    public static IDisposable? BeginGameScope(this ILogger logger, Guid roomId, Guid? roundId = null)
    {
        var fields = new Dictionary<string, object> { ["roomId"] = roomId };
        if (roundId.HasValue)
            fields["roundId"] = roundId.Value;
        return logger.BeginScope(fields);
    }
}
