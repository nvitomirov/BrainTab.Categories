using System.Text.Json;
using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Application.Exceptions;
using BrainTab.Scattegories.Application.Games.Commands.StartGame;
using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rooms.Events;
using BrainTab.Scattegories.Infrastructure.Persistence.Configurations;
using BrainTab.Scattegories.Infrastructure.Persistence.Outbox;
using BrainTab.Scattegories.Infrastructure.Persistence.Rooms;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Games;

public sealed class GameStore(ScattegoriesDbContext database) : IGameStore
{
    private readonly RoomStore _roomStore = new(database);

    public Task<(Room Room, long Version)?> LoadRoomAsync(
        Guid roomId,
        CancellationToken cancellationToken = default)
        => _roomStore.LoadRoomAsync(roomId, cancellationToken);

    public async Task SaveStartedGameAsync(
        Room room,
        StartGameResult startedGame,
        long expectedVersion,
        CancellationToken cancellationToken = default)
    {
        var firstRound = startedGame.FirstRound;
        if (room.Status != RoomStatus.InGame || room.Id != firstRound.RoomId || room.Id != startedGame.Event.RoomId)
        {
            throw new InvalidOperationException("The first round and event must belong to the room that started.");
        }

        await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);

        var updatedRooms = await database.Rooms
            .Where(savedRoom => savedRoom.Id == room.Id
                && EF.Property<long>(savedRoom, RoomMapping.Version) == expectedVersion
                && savedRoom.Status == RoomStatus.Lobby)
            .ExecuteUpdateAsync(updates => updates
                .SetProperty(savedRoom => savedRoom.Status, room.Status)
                .SetProperty(
                    savedRoom => EF.Property<long>(savedRoom, RoomMapping.Version),
                    savedRoom => EF.Property<long>(savedRoom, RoomMapping.Version) + 1),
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
                new GameStartedPayload(startedGame.Event.RoomId, firstRound.Id),
                JsonSerializerOptions.Web),
            OccurredAt = firstRound.StartedAt.ToUniversalTime()
        };

        try
        {
            var roundEntry = database.Rounds.Add(firstRound);
            roundEntry.Property<int>(RoundMapping.Number).CurrentValue = 1;
            database.OutboxMessages.Add(message);
            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        finally
        {
            database.Entry(firstRound).State = EntityState.Detached;
            database.Entry(message).State = EntityState.Detached;
        }
    }
}
