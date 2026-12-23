using BrainTab.Categories.Application.Exceptions;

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
            return Results.Conflict(new { code = exception.Code, error = exception.PublicMessage });
        }
    }
}
