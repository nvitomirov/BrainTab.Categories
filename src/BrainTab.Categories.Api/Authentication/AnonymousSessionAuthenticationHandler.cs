using System.Security.Claims;
using System.Text.Encodings.Web;
using BrainTab.Categories.Application.Participants;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using Microsoft.AspNetCore.Authorization;

namespace BrainTab.Categories.Api.Authentication;

internal sealed class AnonymousSessionAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    internal const string SchemeName = "AnonymousSession";
    internal const string CookieName = "__Host-braintab-session";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        // Health probes are independent of the caller's session and of authentication database access.
        if (Context.GetEndpoint()?.Metadata.GetMetadata<IAllowAnonymous>() is not null)
            return AuthenticateResult.NoResult();
        var token = Request.Cookies[CookieName];
        var sessions = Context.RequestServices.GetService<ParticipantSessionService>();
        if (token is null || sessions is null)
        {
            return AuthenticateResult.NoResult();
        }

        if (await sessions.AuthenticateAsync(token, Context.RequestAborted) is not { } session)
        {
            return AuthenticateResult.Fail("The anonymous session is invalid or expired.");
        }

        var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, session.ParticipantId.ToString())], SchemeName);
        var properties = new AuthenticationProperties { ExpiresUtc = session.ExpiresAt };
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), properties, SchemeName));
    }
}
