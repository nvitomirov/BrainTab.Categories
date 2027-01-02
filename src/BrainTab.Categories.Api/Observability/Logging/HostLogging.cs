using Serilog;
using Serilog.Core;
using Serilog.Events;
using Serilog.Formatting.Compact;
using Serilog.Parsing;
using BrainTab.Categories.Api.Deployment;
using BrainTab.Categories.Api.Realtime;
using BrainTab.Categories.Api.Filters;
using BrainTab.Categories.Application.Exceptions;

namespace BrainTab.Categories.Api.Observability.Logging;

internal static class HostLogging
{
    internal const string ServiceName = "braintab-categories-api";
    internal static readonly string InstanceId = Guid.NewGuid().ToString("N");

    internal static string SafeEnvironment(string environment)
        => environment.Length is > 0 and <= 48 &&
            environment.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.') ? environment : "unknown";

    public static Logger CreateBootstrap(bool migrating)
        => CreateConsole(Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT")
            ?? Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT") ?? Environments.Production,
            migrating ? "migration" : "api");

    private static Logger CreateConsole(string environment, string role, LogEventLevel minimum = LogEventLevel.Information,
        string? revision = null)
        => new LoggerConfiguration()
            .MinimumLevel.Is(minimum)
            .MinimumLevel.Override("Microsoft", LogEventLevel.Warning)
            .MinimumLevel.Override("Npgsql", LogEventLevel.Warning)
            .Enrich.FromLogContext()
            .WriteTo.Sink(new SanitizingSink(environment, role, new LoggerConfiguration()
                .MinimumLevel.Verbose()
                .WriteTo.Console(new CompactJsonFormatter())
                .CreateLogger(), revision))
            .CreateLogger();

    public static Logger Configure(WebApplicationBuilder builder)
    {
        var minimum = builder.Configuration.GetValue("Logging:ApplicationLevel", LogEventLevel.Information);
        var logger = CreateConsole(builder.Environment.EnvironmentName, "api", minimum, DeploymentHosting.Revision(builder.Configuration));
        builder.Logging.ClearProviders();
        builder.Services.AddSerilog(logger, dispose: false);
        return logger;
    }

    // Never render the original template, exception text or arbitrary scope properties.
    internal sealed class SanitizingSink(string environment, string role, ILogEventSink destination, string? revision = null) : ILogEventSink, IDisposable
    {
        private readonly LogEventProperty[] _identity =
        [
            new("serviceName", new ScalarValue(ServiceName)),
            new("serviceVersion", new ScalarValue(typeof(Program).Assembly.GetName().Version?.ToString() ?? "unknown")),
            new("releaseVersion", new ScalarValue(DeploymentHosting.PublicReleaseVersion())),
            new("revision", new ScalarValue(DeploymentHosting.ValidateRevision(revision ?? Environment.GetEnvironmentVariable("BRAINTAB_BUILD_REVISION")
                ?? Environment.GetEnvironmentVariable("RENDER_GIT_COMMIT") ?? DeploymentHosting.CompiledRevision()))),
            new("serviceInstanceId", new ScalarValue(InstanceId)),
            new("environment", new ScalarValue(SafeEnvironment(environment))),
            new("processRole", new ScalarValue(role))
        ];
        private static readonly MessageTemplate Template = new MessageTemplateParser().Parse("{eventName}");
        public void Dispose() => (destination as IDisposable)?.Dispose();

        public void Emit(LogEvent logEvent)
        {
            var eventId = ReadEventId(logEvent.Properties.GetValueOrDefault("EventId"));
            if (logEvent.Level == LogEventLevel.Error && IsOwnedDatabaseFailure(logEvent, eventId))
                return;

            var safe = new LogEvent(logEvent.Timestamp, logEvent.Level, null, Template, [],
                logEvent.TraceId ?? default, logEvent.SpanId ?? default);
            foreach (var property in _identity)
                safe.AddPropertyIfAbsent(property);
            var isRequest = logEvent.Properties.GetValueOrDefault("SourceContext") is ScalarValue { Value: string source }
                && source == typeof(HttpRequestLoggingMiddleware).FullName
                && logEvent.Properties.GetValueOrDefault("eventName") is ScalarValue { Value: "HttpRequestCompleted" };
            var isFailure = logEvent.Properties.GetValueOrDefault("SourceContext") is ScalarValue { Value: string owner }
                && owner == typeof(RequestExceptionMiddleware).FullName;
            var workerSource = logEvent.Properties.GetValueOrDefault("SourceContext") as ScalarValue;
            var admission = workerSource?.Value is string admissionSource && admissionSource == typeof(ApplicationRequestFilter).FullName
                && logEvent.Properties.GetValueOrDefault("eventName") is ScalarValue { Value: "RoomAdmissionRejected" };
            foreach (var (key, value) in logEvent.Properties)
            {
                if (value is ScalarValue field && (workerSource?.Value, key, field.Value) switch
                {
                    ("BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxDispatcher",
                        "ageMs" or "durationMs" or "transactionOpenMs" or "claimMs" or "preClaimMs" or "queueAgeMs", double ms) => double.IsFinite(ms) && ms >= 0,
                    ("BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxBacklogWorker",
                        "oldestAgeMs" or "durationMs", double ms) => double.IsFinite(ms) && ms >= 0,
                    ("BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxBacklogWorker",
                        "pendingCount", long count) => count >= 0,
                    ("BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxDispatcher",
                        "nextAttemptAt", DateTimeOffset) => true,
                    ("BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxDispatcher" or
                        "BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxWorker",
                        "dispatchStage", "publish" or "commit" or "poll") => true,
                    ("BrainTab.Categories.Infrastructure.Persistence.Rounds.RoundExpirationWorker",
                        "transitionDelayMs", double delay) => double.IsFinite(delay) && delay >= 0,
                    _ => false
                })
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (admission && key == "errorCode" && value is ScalarValue { Value: string code }
                    && ApplicationErrorCodes.IsRoomAdmissionConflict(code))
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (IsCorrelationProperty(key, value))
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (isFailure && key == "responseStarted" && value is ScalarValue { Value: bool })
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (isRequest && (key, value) is
                    ("requestMethod" or "routeTemplate" or "outcome", ScalarValue { Value: string }) or
                    ("statusCode", ScalarValue { Value: int }) or
                    ("durationMs", ScalarValue { Value: double }) or
                    ("isSlow", ScalarValue { Value: bool }))
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (value is ScalarValue { Value: string label } && IsLabel(label) && (key == "SourceContext" ||
                    key == "eventName" && logEvent.MessageTemplate.Tokens.OfType<PropertyToken>()
                        .Any(token => token.PropertyName == "eventName")))
                    safe.AddPropertyIfAbsent(new LogEventProperty(key, value));
                if (key == "RoundId" && value is ScalarValue { Value: Guid round } && round != Guid.Empty)
                    safe.AddPropertyIfAbsent(new LogEventProperty("roundId", value));
            }

            if (eventId.HasValue)
                safe.AddPropertyIfAbsent(new LogEventProperty("eventId", new ScalarValue(eventId.Value)));
            safe.AddPropertyIfAbsent(new LogEventProperty("eventName", new ScalarValue("Diagnostic")));
            if (logEvent.Exception is { } error)
                safe.AddPropertyIfAbsent(new LogEventProperty("errorType", new ScalarValue(error.GetType().Name)));
            destination.Emit(safe);
        }

        private static bool IsLabel(string label) => label.Length is > 0 and <= 180 &&
            label.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '.' or '+' or '`');

        private static int? ReadEventId(LogEventPropertyValue? value)
        {
            if (value is StructureValue structure)
                value = structure.Properties.FirstOrDefault(p => p.Name == "Id")?.Value;
            return value is ScalarValue { Value: int id } ? id : null;
        }

        private static bool IsKnownWorker(object? value)
            => value is "OutboxWorker" or "RoundExpirationWorker" or nameof(RoomLifecycleWorker);

        private static bool IsOwnedDatabaseFailure(LogEvent entry, int? eventId)
        {
            var owned = entry.Properties.GetValueOrDefault("requestId") is ScalarValue { Value: Guid requestId } &&
                requestId != Guid.Empty ||
                entry.Properties.GetValueOrDefault("workerName") is ScalarValue worker && IsKnownWorker(worker.Value);
            return owned && (entry.Properties.GetValueOrDefault("SourceContext"), eventId) is
                (ScalarValue { Value: "Microsoft.EntityFrameworkCore.Query" }, 10100) or
                (ScalarValue { Value: "Microsoft.EntityFrameworkCore.Update" }, 10000) or
                (ScalarValue { Value: "Microsoft.EntityFrameworkCore.Database.Command" }, 20102) or
                (ScalarValue { Value: "Microsoft.EntityFrameworkCore.Database.Connection" }, 20004);
        }

        private static bool IsCorrelationProperty(string key, LogEventPropertyValue value)
            => value is ScalarValue scalar && (key, scalar.Value) switch
            {
                ("requestId" or "commandId" or "roomId" or "roundId" or "outboxMessageId", Guid id) => id != Guid.Empty,
                ("commandName", string name) => Enum.GetNames<GameCommand>().Contains(name),
                ("commandOutcome", "Executed" or "Replayed" or "Rejected" or "Failed") => true,
                ("workerName", var worker) => IsKnownWorker(worker),
                ("outboxEventType", "RoomLifecycle" or "GameStarted" or "PlayerJoined" or "AnswersSubmitted" or "RoundStarted"
                    or "RoundReviewStarted" or "RoundReviewCompleted" or "ResultsReady" or "PlayerReady") => true,
                ("attemptNumber", int attempt) => attempt > 0,
                ("errorCode", "internal_error" or "dependency_unavailable" or "operation_timeout" or
                    "outbox_commit_failed" or "outbox_poll_failed" or "outbox_backlog_sample_failed" or "outbox_payload_invalid" or "outbox_publish_failed" or "round_scan_failed" or
                    "round_transition_failed" or "room_lifecycle_sweep_failed" or "migration_failed" or "startup_failed") => true,
                _ => false
            };
    }
}
