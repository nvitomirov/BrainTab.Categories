using System.Security.Cryptography;
using System.Text.Json;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Commands;

public sealed class CommandExecutor(CategoriesDbContext database)
{
    internal async Task<T> ExecuteAsync<T>(Guid participantId, string? commandId, object request,
        Func<Task<T>> execute, CancellationToken cancellationToken)
    {
        await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);
        if (commandId is null)
        {
            var result = await execute();
            await transaction.CommitAsync(cancellationToken);
            return result;
        }

        // Serialize retries before looking up the receipt, including two simultaneous first requests.
        await database.Database.ExecuteSqlAsync(
            $"SELECT id FROM participants WHERE id = {participantId} FOR UPDATE", cancellationToken);
        var hash = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(request)));
        var receipt = await database.RoomCommandReceipts.AsNoTracking()
            .SingleOrDefaultAsync(r => r.ParticipantId == participantId && r.CommandId == commandId, cancellationToken);
        if (receipt is not null)
        {
            if (receipt.RequestHash != hash)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                    "This command ID was already used for a different request.");
            }

            return JsonSerializer.Deserialize<T>(receipt.Result)!;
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
            return resultWithReceipt;
        }
        finally
        {
            addedReceipt.State = EntityState.Detached;
        }
    }
}
