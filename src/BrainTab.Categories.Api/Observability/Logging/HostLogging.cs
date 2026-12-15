using Serilog;
using Serilog.Core;
using Serilog.Events;
using Serilog.Formatting;
using Serilog.Formatting.Compact;
using Serilog.Parsing;

namespace BrainTab.Categories.Api.Observability.Logging;

internal static class HostLogging
{
    public static Logger CreateConsole(LogEventLevel minimum = LogEventLevel.Information)
        => new LoggerConfiguration()
            .MinimumLevel.Is(minimum)
            .MinimumLevel.Override("Microsoft", LogEventLevel.Warning)
            .MinimumLevel.Override("Npgsql", LogEventLevel.Warning)
            .WriteTo.Console(new SafeConsoleFormatter())
            .CreateLogger();

    public static Logger Configure(WebApplicationBuilder builder)
    {
        var minimum = builder.Configuration.GetValue("Logging:ApplicationLevel", LogEventLevel.Information);
        var logger = CreateConsole(minimum);
        builder.Logging.ClearProviders();
        builder.Services.AddSerilog(logger, dispose: false);
        return logger;
    }

    // Never render the original template, exception text or arbitrary scope properties.
    private sealed class SafeConsoleFormatter : ITextFormatter
    {
        private static readonly MessageTemplate Template = new MessageTemplateParser().Parse("{eventName}");
        private readonly CompactJsonFormatter _json = new();

        public void Format(LogEvent logEvent, TextWriter output)
        {
            var safe = new LogEvent(logEvent.Timestamp, logEvent.Level, null, Template, [],
                logEvent.TraceId ?? default, logEvent.SpanId ?? default);
            var isRequest = logEvent.Properties.GetValueOrDefault("SourceContext") is ScalarValue { Value: string source }
                && source == typeof(HttpRequestLoggingMiddleware).FullName
                && logEvent.Properties.GetValueOrDefault("eventName") is ScalarValue { Value: "HttpRequestCompleted" };
            foreach (var (key, value) in logEvent.Properties)
            {
                if (isRequest && (key, value) is
                    ("requestMethod" or "routeTemplate" or "outcome", ScalarValue { Value: string }) or
                    ("statusCode", ScalarValue { Value: int }) or
                    ("durationMs", ScalarValue { Value: double }) or
                    ("isSlow", ScalarValue { Value: bool }))
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (key is "eventName" or "SourceContext" && value is ScalarValue { Value: string })
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (key == "RoundId" && value is ScalarValue { Value: Guid })
                    safe.AddPropertyIfAbsent(new LogEventProperty("roundId", value));
                if (key == "EventId")
                {
                    var id = value is StructureValue structure
                        ? structure.Properties.FirstOrDefault(p => p.Name == "Id")?.Value
                        : value;
                    if (id is ScalarValue { Value: int })
                        safe.AddPropertyIfAbsent(new LogEventProperty("eventId", id));
                }
            }

            safe.AddPropertyIfAbsent(new LogEventProperty("eventName", new ScalarValue("Diagnostic")));
            if (logEvent.Exception is { } error)
                safe.AddPropertyIfAbsent(new LogEventProperty("errorType", new ScalarValue(error.GetType().Name)));
            _json.Format(safe, output);
        }
    }
}
