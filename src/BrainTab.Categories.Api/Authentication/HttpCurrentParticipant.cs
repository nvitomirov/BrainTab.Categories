using System.Security.Claims;
using BrainTab.Categories.Application.Abstractions;

namespace BrainTab.Categories.Api.Authentication;

internal sealed class HttpCurrentParticipant(IHttpContextAccessor httpContext) : ICurrentParticipant
{
    public Guid? Id
    {
        get
        {
            var user = httpContext.HttpContext?.User;
            var identity = user?.Identities.FirstOrDefault(identity => identity.IsAuthenticated);
            var claim = identity?.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            return Guid.TryParse(claim, out var participantId) && participantId != Guid.Empty ? participantId : null;
        }
    }
}
