using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Api.Observability.Logging;

namespace BrainTab.Categories.Api.Filters;

internal static class ApplicationRequestFilter
{
    public static async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        try
        {
            return await next(context);
        }
        catch (ApplicationRequestException exception) when (exception.Failure == ApplicationRequestFailure.Invalid)
        {
            return Results.BadRequest(new { code = exception.Code, error = exception.PublicMessage });
        }
        catch (ApplicationRequestException exception) when (exception.Failure == ApplicationRequestFailure.Forbidden)
        {
            return Results.StatusCode(StatusCodes.Status403Forbidden);
        }
        catch (ApplicationRequestException exception) when (exception.Failure == ApplicationRequestFailure.Unauthorized)
        {
            return Results.Unauthorized();
        }
        catch (ApplicationRequestException exception) when (exception.Failure == ApplicationRequestFailure.NotFound)
        {
            return Results.NotFound();
        }
        catch (ApplicationRequestException exception) when (exception.Failure == ApplicationRequestFailure.Conflict)
        {
            var admission = context.HttpContext.GetEndpoint()?.Metadata.GetMetadata<CommandMetadata>()?.Name
                is GameCommand.CreateRoom or GameCommand.JoinRoom;
            if (admission && ApplicationErrorCodes.IsRoomAdmissionConflict(exception.Code))
            {
                // Never log the response, exception, room code, participant or request contents.
                context.HttpContext.RequestServices.GetRequiredService<ILoggerFactory>()
                    .CreateLogger(typeof(ApplicationRequestFilter).FullName!)
                    .LogInformation("{eventName} {errorCode}", "RoomAdmissionRejected", exception.Code);
            }
            if (admission && exception.Code == ApplicationErrorCodes.ActiveRoomMembership &&
                exception.CurrentRoomCode is { } currentRoomCode)
                return Results.Conflict(new { code = exception.Code, error = exception.PublicMessage, currentRoomCode });
            return Results.Conflict(new { code = exception.Code, error = exception.PublicMessage });
        }
    }
}
