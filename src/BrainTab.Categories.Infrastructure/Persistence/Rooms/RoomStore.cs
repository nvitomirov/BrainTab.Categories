using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed partial class RoomStore(CategoriesDbContext database, TimeProvider? clock = null) : IReviewRoomLookup, IRoomStore
{
    public async Task AddRoomAsync(Room room, CancellationToken cancellationToken = default)
    {
        var entry = database.Rooms.Add(room);
        entry.Property<long>(RoomMapping.Version).CurrentValue = 1;

        for (var position = 0; position < room.Members.Count; position++)
        {
            database.Entry(room.Members[position]).Property<int>(RoomMemberMapping.Position).CurrentValue = position;
        }

        for (var position = 0; position < room.Columns.Count; position++)
        {
            database.Entry(room.Columns[position]).Property<int>(RoomMapping.ColumnPosition).CurrentValue = position;
        }

        await database.SaveChangesAsync(cancellationToken);
    }

    public async Task<(Room Room, long Version)?> LoadRoomAsync(
        Guid roomId,
        CancellationToken cancellationToken = default)
    {
        var saved = await database.Rooms.AsNoTracking()
            .Where(room => room.Id == roomId)
            .Include(room => room.Members.OrderBy(member => EF.Property<int>(member, RoomMemberMapping.Position)))
            .Include(room => room.Configuration)
            .ThenInclude(configuration => configuration.Columns
                .OrderBy(column => EF.Property<int>(column, RoomMapping.ColumnPosition)))
            .AsSingleQuery()
            .Select(room => new { Room = room, Version = EF.Property<long>(room, RoomMapping.Version) })
            .SingleOrDefaultAsync(cancellationToken);

        return saved is null ? null : (saved.Room, saved.Version);
    }

    public Task<Guid?> FindRoundMemberIdAsync(
        Guid roundId, string roomCode, Guid participantId, CancellationToken cancellationToken = default)
    {
        var normalizedCode = roomCode.ToUpperInvariant();
        return (from round in database.Rounds
                join room in database.Rooms on round.RoomId equals room.Id
                where round.Id == roundId && room.Code.ToUpper() == normalizedCode
                from member in room.Members
                where member.ParticipantId == participantId
                select (Guid?)member.Id).SingleOrDefaultAsync(cancellationToken);
    }

    public Task<string?> FindColumnLabelAsync(
        Guid roomId, string columnKey, CancellationToken cancellationToken = default)
        => database.Rooms.Where(room => room.Id == roomId)
            .SelectMany(room => room.Configuration.Columns)
            .Where(column => column.Key == columnKey)
            .Select(column => column.Label)
            .SingleOrDefaultAsync(cancellationToken);
}
