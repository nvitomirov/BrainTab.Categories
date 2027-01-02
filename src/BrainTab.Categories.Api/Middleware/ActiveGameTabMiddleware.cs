using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Participants;

namespace BrainTab.Categories.Api.Middleware;

public sealed class ActiveGameTabMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext http)
    {
        if (http.Request.Path.StartsWithSegments("/api") &&
            !HttpMethods.IsGet(http.Request.Method) &&
            http.Request.RouteValues["code"] is string code &&
            http.RequestServices.GetService<IRoomLifecycle>() is { } lifecycle &&
            http.RequestServices.GetRequiredService<ICurrentParticipant>().Id is Guid participant)
        {
            Guid? tab = Guid.TryParse(http.Request.Headers["X-Game-Tab"], out var tabId) ? tabId : null;
            if (!await lifecycle.MayWriteAsync(participant, code.Trim().ToUpperInvariant(), tab, http.RequestAborted))
            {
                await Results.Conflict(new { code = "INACTIVE_GAME_TAB", error = "This tab is no longer active." }).ExecuteAsync(http);
                return;
            }
        }
        await next(http);
    }
}
