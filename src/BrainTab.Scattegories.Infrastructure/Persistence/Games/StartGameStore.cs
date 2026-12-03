using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Application.Exceptions;
using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;
using BrainTab.Scattegories.Infrastructure.Persistence.Configurations;
using BrainTab.Scattegories.Infrastructure.Persistence.Rooms;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Scattegories.Infrastructure.Persistence.Games;

public sealed class StartGameStore(ScattegoriesDbContext database) : IStartGameStore
{
    private readonly RoomStore _roomStore = new(database);

    public Task<(Room Room, long Version)?> LoadRoomAsync(
        Guid roomId,
        CancellationToken cancellationToken = default)
        => _roomStore.LoadRoomAsync(roomId, cancellationToken);

    public async Task SaveStartedGameAsync(
        Room room,
        Round firstRound,
        long expectedVersion,
        CancellationToken cancellationToken = default)
    {
        if (room.Status != RoomStatus.InGame || room.Id != firstRound.RoomId)
        {
            throw new InvalidOperationException("The first round must belong to the room that started.");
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

        var entry = database.Rounds.Add(firstRound);
        entry.Property<int>(RoundMapping.Number).CurrentValue = 1;

        try
        {
            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        finally
        {
            entry.State = EntityState.Detached;
        }
    }
}
