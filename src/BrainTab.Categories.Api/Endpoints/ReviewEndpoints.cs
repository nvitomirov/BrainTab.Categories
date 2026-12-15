using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Application.Rounds.Commands.SubmitReviewVote;
using BrainTab.Categories.Application.Rounds.Queries.GetCurrentReview;
using Microsoft.AspNetCore.Mvc;

namespace BrainTab.Categories.Api.Endpoints;

internal static class ReviewEndpoints
{
    public static async Task<IResult> GetCurrentAsync(
        string code, Guid roundId, [FromServices] GetCurrentReviewHandler? handler, CancellationToken cancellationToken)
    {
        if (roundId == Guid.Empty)
        {
            return Results.BadRequest(new { error = "A round UUID is required." });
        }

        if (handler is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var current = await handler.HandleAsync(code, roundId, cancellationToken);
        return Results.Ok(new
        {
            roomCode = code.ToUpperInvariant(),
            roundId,
            phase = GamePhase.Reviewing,
            current.Column,
            current.EndsAt,
            answers = current.Answers.Select(answer => new ReviewAnswer(
                answer.AuthorId.ToString(), answer.AuthorId.ToString(), null, answer.Text, answer.CanVote, answer.MyVote)).ToArray(),
            mock = false
        });
    }

    public static async Task<IResult> SubmitAsync(
        string code, Guid roundId, Guid answerId, VoteRequest request,
        [FromServices] SubmitReviewVoteHandler? handler, CancellationToken cancellationToken)
    {
        if (request.Accepted is not bool accepted)
        {
            return Results.BadRequest(new { error = "An accepted decision is required." });
        }

        if (roundId == Guid.Empty || answerId == Guid.Empty || string.IsNullOrWhiteSpace(request.ColumnId))
        {
            return Results.BadRequest(new { error = "A round ID, answer author membership ID, and column ID are required." });
        }

        if (handler is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var voterId = await handler.HandleAsync(code, roundId, answerId, request.ColumnId, accepted, cancellationToken);
        return Results.Ok(new { commandId = request.CommandId, roomCode = code.ToUpperInvariant(), roundId, answerId,
            voterId, accepted, mock = false });
    }
}
