using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

internal static class RoomQueries
{
    internal static async Task<(Room Room, int Version)?> LoadRoomAsync(
        CategoriesDbContext database, Guid roomId,
        CancellationToken cancellationToken = default)
    {
        var saved = await database.Rooms.AsNoTracking()
            .Where(room => room.Id == roomId)
            .Include(room => room.Members.OrderBy(member => EF.Property<int>(member, RoomMemberMapping.Position)))
            .Include(room => room.Configuration)
            .ThenInclude(configuration => configuration.Columns
                .OrderBy(column => EF.Property<int>(column, RoomMapping.ColumnPosition)))
            .AsSingleQuery()
            .Select(room => new { Room = room, Version = EF.Property<int>(room, RoomMapping.Version) })
            .SingleOrDefaultAsync(cancellationToken);

        return saved is null ? null : (saved.Room, saved.Version);
    }
}
