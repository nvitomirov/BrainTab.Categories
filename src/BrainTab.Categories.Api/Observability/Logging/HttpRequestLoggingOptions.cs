using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BrainTab.Categories.Api.Observability.Logging;

internal sealed class HttpRequestLoggingOptions
{
    public bool Enabled { get; set; } = true;
    public int SlowRequestThresholdMs { get; set; } = 500;
    public bool LogSuccessfulHealthChecks { get; set; }
    public bool LogSuccessfulSwaggerRequests { get; set; }
}

internal static class HttpRequestLoggingExtensions
{
    public static void AddHttpRequestLogging(this IServiceCollection services)
    {
        services.TryAddSingleton(TimeProvider.System);
        services.AddOptions<HttpRequestLoggingOptions>()
            .BindConfiguration("Logging:HttpRequests")
            .Validate(o => o.SlowRequestThresholdMs > 0, "SlowRequestThresholdMs must be positive.")
            .ValidateOnStart();
    }
}
