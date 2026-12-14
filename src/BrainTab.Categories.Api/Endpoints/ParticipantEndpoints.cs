using BrainTab.Categories.Api.Authentication;
using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Application.Participants;
using BrainTab.Categories.Domain.Participants;
using Microsoft.AspNetCore.Mvc;

namespace BrainTab.Categories.Api.Endpoints;

internal static class ParticipantEndpoints
{
    public static async Task<IResult> GetAsync(
        [FromServices] ParticipantSessionService? sessions, CancellationToken cancellationToken)
    {
        if (sessions is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var participant = await sessions.GetProfileAsync(cancellationToken);
        return participant is null ? Results.Unauthorized() : Results.Ok(Profile(participant));
    }

    public static async Task<IResult> CreateAsync(
        ProfileRequest request, HttpContext context, [FromServices] ParticipantSessionService? sessions,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Nickname))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["nickname"] = ["A nickname is required."] });
        }

        if (sessions is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var result = await sessions.CreateProfileAsync(request.Nickname, request.Avatar, cancellationToken);
        if (result.Cookie is { } cookie)
        {
            SetSessionCookie(context.Response, cookie);
        }

        return Results.Ok(Profile(result.Participant));
    }

    public static async Task<IResult> RenewAsync(
        HttpContext context, [FromServices] ParticipantSessionService? sessions, CancellationToken cancellationToken)
    {
        if (sessions is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var renewed = await sessions.RenewAsync(context.Request.Cookies[AnonymousSessionAuthenticationHandler.CookieName], cancellationToken);
        if (renewed is null)
        {
            return Results.Unauthorized();
        }

        SetSessionCookie(context.Response, renewed.Cookie);
        return Results.Ok(new { participant = Profile(renewed.Participant), expiresAt = renewed.Cookie.ExpiresAt, mock = false });
    }

    private static object Profile(Participant participant)
        => new { playerId = participant.Id, nickname = participant.Nickname, avatar = participant.AvatarKey, mock = false };

    private static void SetSessionCookie(HttpResponse response, SessionCookie cookie)
        => response.Cookies.Append(AnonymousSessionAuthenticationHandler.CookieName, cookie.Token, new CookieOptions
        {
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Lax,
            Path = "/",
            Expires = cookie.ExpiresAt
        });
}
