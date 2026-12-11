using System.Security.Claims;
using System.Text.Encodings.Web;
using BrainTab.Categories.Application.Participants;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;

namespace BrainTab.Categories.Api;

internal sealed class AnonymousSessionAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    internal const string SchemeName = "AnonymousSession";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var token = Request.Cookies[ParticipantEndpoints.CookieName];
        var sessions = Context.RequestServices.GetService<ParticipantSessionService>();
        if (token is null || sessions is null)
        {
            return AuthenticateResult.NoResult();
        }

        var participantId = await sessions.AuthenticateAsync(token, Context.RequestAborted);
        if (participantId is not Guid id)
        {
            return AuthenticateResult.Fail("The anonymous session is invalid or expired.");
        }

        var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, id.ToString())], SchemeName);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName));
    }
}
