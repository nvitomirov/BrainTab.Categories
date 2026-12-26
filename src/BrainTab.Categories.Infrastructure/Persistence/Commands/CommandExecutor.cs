using System.Security.Cryptography;
using System.Text.Json;
using BrainTab.Categories.Application.Diagnostics;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Application.Rounds.Commands.ContinueRound;
using BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;
using BrainTab.Categories.Application.Rounds.Commands.SubmitReviewVote;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Persistence.Commands;

public sealed class CommandExecutor(CategoriesDbContext database, OperationContext? operation = null,
    ILogger<CommandExecutor>? logger = null)
{
    internal IDisposable? BeginGameScope(Guid roomId, Guid? roundId = null)
    {
        operation?.Identify(roomId, roundId);
        return logger?.BeginGameScope(roomId, roundId);
    }

    internal async Task<T> ExecuteAsync<T>(Guid participantId, Guid commandId, object request,
        Func<Task<T>> execute, CancellationToken cancellationToken, Func<T, Task<object?>>? legacyRequest = null,
        bool startsGame = false, bool createsRoom = false)
    {
        await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);

        // Serialize retries before looking up the receipt, including two simultaneous first requests.
        await database.Database.ExecuteSqlAsync(
            $"SELECT id FROM participants WHERE id = {participantId} FOR UPDATE", cancellationToken);
        static string Hash(object value) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value)));
        var hash = Hash(request);
        var receipt = await database.RoomCommandReceipts.AsNoTracking()
            .SingleOrDefaultAsync(r => r.ParticipantId == participantId && r.CommandId == commandId, cancellationToken);
        if (receipt is not null)
        {
            if (receipt.RequestHash != hash)
            {
                var legacy = legacyRequest is null ? null : await legacyRequest(JsonSerializer.Deserialize<T>(receipt.Result)!);
                if (legacy is null || receipt.RequestHash != Hash(legacy))
                    throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                        "This command ID was already used for a different request.");
            }

            var replay = JsonSerializer.Deserialize<T>(receipt.Result)!;
            if (replay is RoomView view)
                operation?.Identify(view.Id, view.Round?.Id);
            if (replay is SavedAnswerResult edit)
                operation?.IdentifyRound(edit.RoundId);
            if (replay is ReviewVoteResult vote)
                operation?.IdentifyRound(vote.RoundId);
            if (replay is ContinueRoundResult continuation)
                operation?.IdentifyRound(continuation.RoundId);
            operation?.RecordReceipt(replayed: true);
            logger?.LogInformation("{eventName} {commandId}", "CommandReplayed", commandId);
            return replay;
        }

        var resultWithReceipt = await execute();
        var addedReceipt = database.RoomCommandReceipts.Add(new RoomCommandReceipt
        {
            ParticipantId = participantId,
            CommandId = commandId,
            RequestHash = hash,
            Result = JsonSerializer.Serialize(resultWithReceipt)
        });
        try
        {
            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            operation?.RecordReceipt(replayed: false);
            if (createsRoom) GameTelemetry.RecordRoomCreated();
            if (startsGame && resultWithReceipt is RoomView { Round: { } round } game)
            {
                GameTelemetry.RecordGameStarted();
                logger?.LogInformation("{eventName} {commandId} {roomId} {roundId}",
                    "GameStarted", commandId, game.Id, round.Id);
            }
            else
                logger?.LogInformation("{eventName} {commandId}", "CommandCommitted", commandId);
            return resultWithReceipt;
        }
        finally
        {
            addedReceipt.State = EntityState.Detached;
        }
    }
}
