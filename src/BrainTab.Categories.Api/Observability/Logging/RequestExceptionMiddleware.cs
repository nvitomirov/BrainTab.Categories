namespace BrainTab.Categories.Api.Observability.Logging;

internal sealed class RequestExceptionMiddleware(RequestDelegate next, ILogger<RequestExceptionMiddleware> logger,
    IHostApplicationLifetime lifetime)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested ||
            lifetime.ApplicationStopping.IsCancellationRequested)
        {
            context.Features.Set(new RequestTermination(Cancelled: true));
            context.Abort();
        }
        catch (IOException) when (context.RequestAborted.IsCancellationRequested)
        {
            context.Features.Set(new RequestTermination(Cancelled: true));
            context.Abort();
        }
        catch (BadHttpRequestException error) when (!context.Response.HasStarted && error.StatusCode is >= 400 and < 500)
        {
            context.Response.Clear();
            context.Response.StatusCode = error.StatusCode;
            context.Response.Headers.CacheControl = "no-store";
        }
        catch (Exception error)
        {
            var started = context.Response.HasStarted;
            context.Features.Set(new RequestTermination(Cancelled: false,
                NoResponse: !started && context.RequestAborted.IsCancellationRequested));
            var code = error switch
            {
                TimeoutException or Npgsql.NpgsqlException { InnerException: TimeoutException } => "operation_timeout",
                Npgsql.PostgresException { SqlState: "57P03" } => "dependency_unavailable",
                Npgsql.NpgsqlException { InnerException: System.Net.Sockets.SocketException } => "dependency_unavailable",
                _ => "internal_error"
            };
            var status = started ? context.Response.StatusCode : StatusCodes.Status500InternalServerError;
            using var command = HttpRequestLoggingMiddleware.BeginCompletionScope(logger, context, status, failed: true);
            logger.LogError(new EventId(2002), error,
                "{eventName} {errorCode} {responseStarted}", "RequestFailed", code, started);
            if (started || context.RequestAborted.IsCancellationRequested)
            {
                context.Abort();
                return;
            }

            context.Response.Clear();
            context.Response.Headers.CacheControl = "no-store";
            var problem = Results.Problem(title: "An unexpected error occurred.",
                statusCode: StatusCodes.Status500InternalServerError, extensions: new Dictionary<string, object?>
                {
                    ["errorCode"] = "internal_error",
                    ["requestId"] = context.Features.Get<RequestLogIdentity>()?.Id
                });
            try
            {
                await problem.ExecuteAsync(context);
            }
            catch (Exception writeError) when (context.RequestAborted.IsCancellationRequested &&
                writeError is OperationCanceledException or IOException)
            {
                context.Features.Set(new RequestTermination(Cancelled: false, NoResponse: !context.Response.HasStarted));
                context.Abort();
            }
        }
    }
}

internal sealed record RequestLogIdentity(Guid Id);
internal sealed record RequestTermination(bool Cancelled, bool NoResponse = false);
