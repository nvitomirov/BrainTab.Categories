using System.Diagnostics;
using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Application.Diagnostics;

namespace BrainTab.Categories.Api.Observability.Logging;

internal enum GameCommand
{
    CreateRoom, JoinRoom, StartGame, SaveAnswer, SubmitAnswers, SubmitVote, ConfirmNextRound, LeaveRoom, FinishGame, ChangeLetterPreview
}

internal sealed record CommandMetadata(GameCommand Name);

internal sealed class CommandCorrelationFilter(ILogger<CommandCorrelationFilter> logger) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        var operation = http.RequestServices.GetRequiredService<OperationContext>();
        http.Features.Set(operation);
        var command = context.Arguments.OfType<ICommandRequest>().FirstOrDefault();
        if (command is null)
            return await next(context);
        if (command.CommandId == Guid.Empty)
            return Results.BadRequest(new { error = "A non-empty command UUID is required." });

        var metadata = http.GetEndpoint()?.Metadata.GetMetadata<CommandMetadata>();
        if (metadata is null)
            return await next(context);

        var fields = new CommandFields(command.CommandId, metadata.Name);
        http.Features.Set(fields);
        using var scope = logger.BeginScope(fields.Properties());
        var started = Stopwatch.GetTimestamp();
        var outcome = "failure";
        try
        {
            var result = await next(context);
            outcome = result is IStatusCodeHttpResult status && status.StatusCode >= 400 ? "rejected" : "success";
            return result;
        }
        finally
        {
            GameTelemetry.RecordCommand(metadata.Name.ToString(), outcome, Stopwatch.GetElapsedTime(started));
        }
    }
}

internal sealed record CommandFields(Guid Id, GameCommand Name)
{
    public Dictionary<string, object> Properties() => new()
    {
        ["commandId"] = Id, ["commandName"] = Name.ToString()
    };
}
