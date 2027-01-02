using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Application.Rounds.Commands.SubmitRoundAnswers;
using Microsoft.AspNetCore.Mvc;

namespace BrainTab.Categories.Api.Endpoints;

internal static class RoundEndpoints
{
    public static async Task<IResult> SubmitAsync(string code, Guid roundId, CommandRequest request,
        [FromServices] SubmitSavedAnswersHandler? handler, CancellationToken cancellationToken)
    {
        if (handler is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var result = await handler.HandleAsync(code, roundId, request.CommandId, cancellationToken);
        return Results.Ok(new SubmitAnswersResponse(request.CommandId, code.Trim().ToUpperInvariant(), roundId,
            true, result.SubmittedAt, result.IsFirstSubmission,
            result.Reviewing ? GamePhase.Reviewing : GamePhase.Answering, result.StateVersion));
    }
}
