using System.Text.Json;
using BrainTab.Categories.Application.Diagnostics;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rooms.Events;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace BrainTab.Categories.Infrastructure.Persistence.Games;

public sealed class GameStore(CategoriesDbContext database, ILogger<GameStore>? logger = null) : IGameStore
{
    public Task<(Room Room, int Version)?> LoadRoomAsync(
        Guid roomId,
        CancellationToken cancellationToken = default)
        => RoomQueries.LoadRoomAsync(database, roomId, cancellationToken);

    public async Task SaveStartedGameAsync(
        Room room,
        StartGameResult startedGame,
        int expectedVersion,
        CancellationToken cancellationToken = default)
    {
        var firstRound = startedGame.FirstRound;
        if (room.Status != RoomStatus.InGame || room.Id != firstRound.RoomId || room.Id != startedGame.Event.RoomId)
        {
            throw new InvalidOperationException("The first round and event must belong to the room that started.");
        }

        await using var transaction = database.Database.CurrentTransaction is null
            ? await database.Database.BeginTransactionAsync(cancellationToken)
            : null;

        var updatedRooms = await database.Rooms
            .Where(savedRoom => savedRoom.Id == room.Id
                && EF.Property<int>(savedRoom, RoomMapping.Version) == expectedVersion
                && EF.Property<int>(savedRoom, RoomMapping.Version) < int.MaxValue
                && savedRoom.Status == RoomStatus.Lobby)
            .ExecuteUpdateAsync(updates => updates
                .SetProperty(savedRoom => savedRoom.Status, room.Status)
                .SetProperty(
                    savedRoom => EF.Property<int>(savedRoom, RoomMapping.Version),
                    savedRoom => EF.Property<int>(savedRoom, RoomMapping.Version) + 1),
                cancellationToken);

        if (updatedRooms == 0)
        {
            throw new GameStartConflictException(room.Id);
        }

        var message = new OutboxMessage
        {
            Id = Guid.NewGuid(),
            EventType = nameof(GameStarted),
            Payload = JsonSerializer.Serialize(
                new GameStartedPayload(startedGame.Event.RoomId, firstRound.Id, expectedVersion + 1),
                JsonSerializerOptions.Web),
            OccurredAt = firstRound.StartedAt.ToUniversalTime()
        };

        try
        {
            var roundEntry = database.Rounds.Add(firstRound);
            roundEntry.Property<int>(RoundMapping.Number).CurrentValue = 1;
            database.OutboxMessages.Add(message);
            await database.SaveChangesAsync(cancellationToken);
            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
                // An outer command transaction owns its own completion event.
                GameTelemetry.RecordGameStarted();
                logger?.LogInformation("{eventName} {roomId} {roundId}", "GameStarted", room.Id, firstRound.Id);
            }
        }
        finally
        {
            database.Entry(firstRound).State = EntityState.Detached;
            database.Entry(message).State = EntityState.Detached;
        }
    }
}
