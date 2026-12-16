using Serilog;
using Serilog.Core;
using Serilog.Events;
using Serilog.Formatting;
using Serilog.Formatting.Compact;
using Serilog.Parsing;

namespace BrainTab.Categories.Api.Observability.Logging;

internal static class HostLogging
{
    private static readonly string InstanceId = Guid.NewGuid().ToString("N");

    public static Logger CreateBootstrap(bool migrating)
        => CreateConsole(Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT")
            ?? Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT") ?? Environments.Production,
            migrating ? "migration" : "api");

    private static Logger CreateConsole(string environment, string role, LogEventLevel minimum = LogEventLevel.Information)
        => new LoggerConfiguration()
            .MinimumLevel.Is(minimum)
            .MinimumLevel.Override("Microsoft", LogEventLevel.Warning)
            .MinimumLevel.Override("Npgsql", LogEventLevel.Warning)
            .Enrich.FromLogContext()
            .WriteTo.Console(new SafeConsoleFormatter(environment, role))
            .CreateLogger();

    public static Logger Configure(WebApplicationBuilder builder)
    {
        var minimum = builder.Configuration.GetValue("Logging:ApplicationLevel", LogEventLevel.Information);
        var logger = CreateConsole(builder.Environment.EnvironmentName, "api", minimum);
        builder.Logging.ClearProviders();
        builder.Services.AddSerilog(logger, dispose: false);
        return logger;
    }

    // Never render the original template, exception text or arbitrary scope properties.
    private sealed class SafeConsoleFormatter(string environment, string role) : ITextFormatter
    {
        private readonly LogEventProperty[] _identity =
        [
            new("serviceName", new ScalarValue("braintab-categories-api")),
            new("serviceVersion", new ScalarValue(typeof(Program).Assembly.GetName().Version?.ToString() ?? "unknown")),
            new("serviceInstanceId", new ScalarValue(InstanceId)),
            new("environment", new ScalarValue(environment.Length is > 0 and <= 48 &&
                environment.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.') ? environment : "unknown")),
            new("processRole", new ScalarValue(role))
        ];
        private static readonly MessageTemplate Template = new MessageTemplateParser().Parse("{eventName}");
        private readonly CompactJsonFormatter _json = new();

        public void Format(LogEvent logEvent, TextWriter output)
        {
            var safe = new LogEvent(logEvent.Timestamp, logEvent.Level, null, Template, [],
                logEvent.TraceId ?? default, logEvent.SpanId ?? default);
            foreach (var property in _identity)
                safe.AddPropertyIfAbsent(property);
            var isRequest = logEvent.Properties.GetValueOrDefault("SourceContext") is ScalarValue { Value: string source }
                && source == typeof(HttpRequestLoggingMiddleware).FullName
                && logEvent.Properties.GetValueOrDefault("eventName") is ScalarValue { Value: "HttpRequestCompleted" };
            foreach (var (key, value) in logEvent.Properties)
            {
                if (IsCorrelationProperty(key, value))
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (isRequest && (key, value) is
                    ("requestMethod" or "routeTemplate" or "outcome", ScalarValue { Value: string }) or
                    ("statusCode", ScalarValue { Value: int }) or
                    ("durationMs", ScalarValue { Value: double }) or
                    ("isSlow", ScalarValue { Value: bool }))
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (value is ScalarValue { Value: string } && (key == "SourceContext" ||
                    key == "eventName" && logEvent.MessageTemplate.Tokens.OfType<PropertyToken>()
                        .Any(token => token.PropertyName == "eventName")))
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (key == "RoundId" && value is ScalarValue { Value: Guid round } && round != Guid.Empty)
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

        private static bool IsCorrelationProperty(string key, LogEventPropertyValue value)
            => value is ScalarValue scalar && (key, scalar.Value) switch
            {
                ("requestId" or "commandId" or "roomId" or "roundId" or "outboxMessageId", Guid id) => id != Guid.Empty,
                ("commandName", string name) => Enum.GetNames<GameCommand>().Contains(name),
                ("commandOutcome", "Executed" or "Replayed" or "Rejected" or "Failed") => true,
                ("workerName", "OutboxWorker" or "RoundExpirationWorker") => true,
                ("outboxEventType", "GameStarted" or "PlayerJoined" or "AnswersSubmitted" or "RoundStarted"
                    or "RoundReviewStarted" or "RoundReviewCompleted" or "ResultsReady" or "PlayerReady") => true,
                ("attemptNumber", int attempt) => attempt > 0,
                _ => false
            };
    }
}
