using BrainTab.Categories.Application.Rounds.Commands.ContinueRound;
using BrainTab.Categories.Application.Rounds.Queries.GetRoundResults;
using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;
using BrainTab.Categories.Domain.Rooms;
using Microsoft.AspNetCore.Mvc;

namespace BrainTab.Categories.Api.Endpoints;

internal static class RoomEndpoints
{
    public static async Task<IResult> SaveAnswerAsync(string code, Guid roundId, string columnId,
        SaveAnswerRequest request, [FromServices] SaveAnswerHandler? handler, CancellationToken cancellationToken)
    {
        if (handler is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var saved = await handler.HandleAsync(code, roundId, columnId, request.Answer, request.CommandId, cancellationToken);
        return Results.Ok(new SaveAnswerResponse(saved.CommandId, saved.RoomCode, saved.RoundId, saved.ColumnId,
            saved.PlayerId, saved.Answer, saved.SavedAt, saved.StateVersion));
    }

    public static async Task<IResult> CreateAsync(CreateRoomRequest request,
        [FromServices] CreateRoomHandler? handler, CancellationToken cancellationToken)
    {
        if (handler is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var settings = request.Configuration;
        var columns = settings?.Columns?.Select(column =>
            new RoomColumn(column?.Id?.Trim() ?? "", column?.Name?.Trim() ?? "")).ToArray();
        var room = await handler.HandleAsync(request.CommandId, settings?.PlayerCapacity,
            settings?.RoundDurationSeconds, columns, settings?.GameLanguage, cancellationToken, pronounceableCode: request.PronounceableCode,
            excludedLetters: settings?.ExcludedLetters, previewLetters: settings?.PreviewLetters ?? false);
        return Results.Ok(new RoomCommandResponse(request.CommandId, Snapshot(room)));
    }

    public static async Task<IResult> JoinAsync(string code, CommandRequest request,
        [FromServices] JoinRoomHandler? handler, CancellationToken cancellationToken)
    {
        if (handler is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var room = await handler.HandleAsync(code, request.CommandId, cancellationToken);
        return Results.Ok(new RoomCommandResponse(request.CommandId, Snapshot(room)));
    }

    public static async Task<IResult> StartAsync(string code, CommandRequest request,
        [FromServices] StartGameHandler? handler, [FromServices] IRoomStore? store,
        [FromServices] ICurrentParticipant current, [FromServices] TimeProvider? clock,
        CancellationToken cancellationToken)
    {
        if (handler is null || store is null || clock is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        var room = await handler.StartRoomAsync(store, current, code, request.CommandId, clock, cancellationToken);
        return Results.Ok(new RoomCommandResponse(request.CommandId, Snapshot(room)));
    }

    public static async Task<IResult> GetAsync(string code, [FromServices] GetRoomHandler? handler,
        CancellationToken cancellationToken)
    {
        if (handler is null)
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }

        return Results.Ok(Snapshot(await handler.HandleAsync(code, cancellationToken)));
    }

    public static async Task<IResult> ChangeLetterPreviewAsync(string code, Guid roundId, LetterPreviewRequest request,
        [FromServices] BrainTab.Categories.Application.Rounds.Commands.ChangeLetterPreview.ChangeLetterPreviewHandler? handler,
        CancellationToken token)
    {
        if (handler is null) return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        var room = await handler.HandleAsync(code, roundId, request.CommandId, request.Redraw, token);
        return Results.Ok(new RoomCommandResponse(request.CommandId, Snapshot(room)));
    }

    public static async Task<IResult> ContinueAsync(string code, Guid roundId, CommandRequest request,
        [FromServices] ContinueRoundHandler? handler, CancellationToken token)
    {
        if (handler is null) return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        return Results.Ok(await handler.HandleAsync(code, roundId, request.CommandId, token));
    }

    public static async Task<IResult> ResultsAsync(string code, Guid roundId, [FromServices] GetRoundResultsHandler? handler,
        CancellationToken cancellationToken)
    {
        if (roundId == Guid.Empty) return Results.BadRequest();
        if (handler is null) return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        var room = await handler.HandleAsync(code, roundId, cancellationToken);
        return Results.Ok(MapResults(room, room.Round!));
    }

    private static RoundResults? MapResults(RoomView room, RoomRoundView round)
    {
        if (round.Results is null) return null;
        var players = round.Results.Players.Select(p => new PlayerResult(p.MemberId.ToString(),
            room.Members.Single(m => m.MemberId == p.MemberId).Nickname, p.Total, p.Rank,
            p.Cells.Select(c => new ScoreCell(c.ColumnId, c.Answer, c.Points, c.Reason.ToString().ToLowerInvariant(),
                c.RejectionVotes, c.EligibleVoters, c.Example)).ToArray())).ToArray();
        return new RoundResults(room.Code, round.Id.ToString(), room.Version, GamePhase.Results, round.Letter, players);
    }

    private static RoomSnapshot Snapshot(RoomView room)
    {
        var settings = new RoomSettings(room.PlayerCapacity, room.RoundDurationSeconds, room.ReviewDurationSeconds,
            room.Columns.Select(column => new ColumnRequest(column.Key, column.Label)).ToArray(), room.GameLanguage, room.Alphabet);
        var members = room.Members.Select(member => new MemberSnapshot(member.MemberId.ToString(),
            member.Nickname, member.Avatar, member.MemberId == room.HostMemberId, member.Status != RoomMemberStatus.Left,
            room.Round?.SubmittedMembers?.Contains(member.MemberId) == true,
            member.ReadyForNext, member.Status.ToString().ToLowerInvariant(), member.ReconnectDeadline)).ToArray();
        var phase = room.Status switch
        {
            RoomStatus.Lobby => GamePhase.Lobby,
            RoomStatus.InGame => GamePhase.Answering,
            _ => GamePhase.Finished
        };
        RoundSnapshot? snapshot = null;
        if (room.Round is { } round)
        {
            var roundId = round.Id.ToString();
            phase = round.IsPreviewing ? GamePhase.Preview : round.ReviewCompleted ? GamePhase.Results
                : round.Review is null && !round.WaitingForNext ? GamePhase.Answering : GamePhase.Reviewing;
            var review = round.Review is { } active
                ? new ReviewSnapshot(room.Code, roundId, room.Version, phase,
                    new ColumnRequest(active.Column.Id, active.Column.Name), active.EndsAt,
                    active.Answers.Select(answer => new ReviewAnswer(answer.AuthorId.ToString(),
                        answer.AuthorId.ToString(), room.Members.Single(m => m.MemberId == answer.AuthorId).Nickname,
                        answer.Text, answer.CanVote, answer.MyVote)).ToArray())
                : null;
            snapshot = new RoundSnapshot(roundId, round.Number, round.Letter, round.StartedAt, round.EndsAt,
                review?.Column.Id, review?.EndsAt,
                round.MyAnswers?.Select(answer => new SavedAnswer(answer.CategoryKey, answer.Text, true)).ToArray(),
                review, MapResults(room, round), round.SubmittedAt, round.WaitingForNext, round.CanRedraw);
        }

        var standings = room.Standings?.Select(p => new StandingSnapshot(p.MemberId.ToString(),
            room.Members.Single(m => m.MemberId == p.MemberId).Nickname, p.Total, p.Rank)).ToArray();
        return new RoomSnapshot(room.Id.ToString(), room.Code, $"/join/{room.Code}", room.Version,
            phase, room.CurrentMemberId.ToString(), room.HostMemberId.ToString(), settings, members, snapshot, Standings: standings);
    }
}
