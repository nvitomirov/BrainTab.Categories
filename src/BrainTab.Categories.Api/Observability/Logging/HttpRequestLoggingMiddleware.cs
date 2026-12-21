using BrainTab.Categories.Application.Diagnostics;
using Microsoft.Extensions.Options;

namespace BrainTab.Categories.Api.Observability.Logging;

internal sealed partial class HttpRequestLoggingMiddleware(
    RequestDelegate next, ILogger<HttpRequestLoggingMiddleware> logger,
    IOptions<HttpRequestLoggingOptions> options, TimeProvider clock)
{
    private readonly HttpRequestLoggingOptions _settings = options.Value;

    public async Task InvokeAsync(HttpContext context)
    {
        var identity = new RequestLogIdentity(Guid.NewGuid());
        context.Features.Set(identity);
        using var requestScope = logger.BeginScope(new Dictionary<string, object> { ["requestId"] = identity.Id });
        var route = (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText;
        if (route == "{*path:nonfile}") route = null;
        if (!_settings.Enabled || route == "/hubs/game")
        {
            await next(context);
            return;
        }

        var swagger = route is null && context.Request.Path.StartsWithSegments("/swagger");
        var method = context.Request.Method switch
        {
            "GET" or "POST" or "PUT" or "DELETE" or "PATCH" or "OPTIONS" or "HEAD" or "TRACE" or "CONNECT"
                => context.Request.Method,
            _ => "OTHER"
        };
        var start = clock.GetTimestamp();
        var result = Execution.Failed;
        try
        {
            await next(context);
            result = Execution.Completed;
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            result = Execution.Cancelled;
            throw;
        }
        finally
        {
            var returned = result == Execution.Completed;
            var termination = context.Features.Get<RequestTermination>();
            if (termination is not null)
                result = termination.Cancelled ? Execution.Cancelled : Execution.Failed;
            int? status = context.Response.HasStarted ||
                (returned && result != Execution.Cancelled && termination?.NoResponse != true)
                ? context.Response.StatusCode : null;
            using var scope = BeginCompletionScope(logger, context, status, result == Execution.Failed);
            Record(method, route, swagger, status, result, clock.GetElapsedTime(start).TotalMilliseconds);
        }
    }

    // The endpoint scope ends before the response is written. Restore its approved fields for completion.
    internal static IDisposable? BeginCompletionScope(ILogger logger, HttpContext context, int? status, bool failed)
    {
        var operation = context.Features.Get<OperationContext>();
        var command = context.Features.Get<CommandFields>();
        if (command is null && operation?.RoomId is null)
            return null;

        var fields = command?.Properties() ?? [];
        if (operation?.RoomId is Guid room) fields["roomId"] = room;
        if (operation?.RoundId is Guid round) fields["roundId"] = round;
        if (command is not null)
        {
            var outcome = operation?.Replayed switch
            {
                true => "Replayed",
                false => "Executed",
                _ when failed || status >= 500 => "Failed",
                _ when status >= 400 => "Rejected",
                _ when status is >= 200 and < 300 && command.Name == GameCommand.SubmitVote => "Executed",
                _ => null
            };
            if (outcome is not null) fields["commandOutcome"] = outcome;
        }
        return logger.BeginScope(fields);
    }

    private void Record(string method, string? route, bool swagger, int? status,
        Execution result, double elapsed)
    {
        if (result == Execution.Completed && status < 400 && ((route is "/api/health" or "/api/health/startup" or "/api/health/ready" && !_settings.LogSuccessfulHealthChecks)
            || (swagger && !_settings.LogSuccessfulSwaggerRequests)))
            return;

        var template = route ?? (swagger && status < 400 ? "swagger" : "unmatched");
        var slow = elapsed > _settings.SlowRequestThresholdMs;
        var outcome = status switch
        {
            _ when result == Execution.Cancelled => "Cancelled",
            _ when result == Execution.Failed => "Failed",
            >= 500 => "Failed",
            429 => "RateLimited",
            409 => "Conflict",
            404 => "NotFound",
            403 => "Forbidden",
            401 => "Unauthorized",
            >= 400 => "Rejected",
            >= 300 => "Redirected",
            _ => "Success"
        };
        var level = outcome switch
        {
            "Cancelled" => LogLevel.Debug,
            "Failed" => LogLevel.Error,
            "RateLimited" => LogLevel.Warning,
            _ when slow => LogLevel.Warning,
            _ => LogLevel.Information
        };
        Completed(logger, level, "HttpRequestCompleted", method, template, status, elapsed, outcome, slow);
    }

    private enum Execution { Completed, Cancelled, Failed }

    [LoggerMessage(EventId = 2001, Message = "{eventName} {requestMethod} {routeTemplate} {statusCode} {durationMs} {outcome} {isSlow}")]
    private static partial void Completed(ILogger logger, LogLevel level, string eventName, string requestMethod,
        string routeTemplate, int? statusCode, double durationMs, string outcome, bool isSlow);
}
