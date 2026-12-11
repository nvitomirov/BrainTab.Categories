using System.Security.Claims;
using BrainTab.Categories.Application.Rounds.Commands.CastRoundVote;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;

namespace BrainTab.Categories.Api;

internal static class ReviewVoting
{
    public static async Task<IResult> SubmitAsync(
        string code, string roundId, string answerId, VoteRequest request, HttpContext context,
        IWebHostEnvironment environment, IConfiguration configuration, CancellationToken cancellationToken)
    {
        var handler = context.RequestServices.GetService<CastRoundVoteHandler>();
        var mock = handler is null || roundId == MockResponses.RoundId;
        if (!mock)
        {
            context.Response.Headers.Remove("X-Mock-Api");
        }

        if (request.Accepted is not bool accepted)
        {
            return Results.BadRequest(new { error = "An accepted decision is required." });
        }

        if (mock)
        {
            return Results.Ok(new
            {
                commandId = request.CommandId,
                roomCode = code.ToUpperInvariant(),
                roundId,
                answerId,
                voterId = MockResponses.PlayerId(MockResponses.Player(context)),
                accepted,
                stateVersion = 3,
                mock = true
            });
        }

        var identity = context.User.Identities.FirstOrDefault(identity => identity.IsAuthenticated);
        var participant = identity?.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        if (identity is null && environment.IsDevelopment()
            && configuration.GetValue<bool>("ReviewVoting:AllowDevelopmentIdentity"))
        {
            participant = context.Request.Headers["X-Development-Participant-Id"];
        }

        if (!Guid.TryParse(participant, out var participantId) || participantId == Guid.Empty)
        {
            return Results.Unauthorized();
        }

        if (!Guid.TryParse(roundId, out var parsedRoundId) || parsedRoundId == Guid.Empty
            || !Guid.TryParse(answerId, out var authorId) || authorId == Guid.Empty
            || string.IsNullOrWhiteSpace(request.ColumnId))
        {
            return Results.BadRequest(new { error = "A round ID, answer author membership ID, and column ID are required." });
        }

        var rooms = context.RequestServices.GetRequiredService<RoomStore>();
        var voterId = await rooms.FindRoundMemberIdAsync(parsedRoundId, code, participantId, cancellationToken);
        if (voterId is null)
        {
            return Results.NotFound();
        }

        try
        {
            await handler!.HandleAsync(
                parsedRoundId, request.ColumnId, voterId.Value, authorId, isRejection: !accepted, cancellationToken);
        }
        catch (RoundVoteRejectedException exception)
        {
            return Results.Conflict(new { error = exception.Message });
        }
        catch (KeyNotFoundException)
        {
            return Results.NotFound();
        }

        return Results.Ok(new
        {
            commandId = request.CommandId,
            roomCode = code.ToUpperInvariant(),
            roundId = parsedRoundId,
            answerId = authorId,
            voterId,
            accepted,
            mock = false
        });
    }
}
