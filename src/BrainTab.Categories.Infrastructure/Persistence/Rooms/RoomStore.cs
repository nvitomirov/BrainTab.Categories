using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Commands;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed partial class RoomStore(CategoriesDbContext database, CommandExecutor commands,
    IGameStore games, TimeProvider clock, LifecycleSettings? settings = null,
    WorkerHealthTracker? tracker = null, Func<bool, string>? codeGenerator = null) : IRoomStore, IRoomLifecycle, IGameLanguageCatalog
{
    private LifecycleSettings Settings { get; } = settings ?? new();

    public async Task AddRoomAsync(Room room, CancellationToken cancellationToken = default)
    {
        var entry = database.Rooms.Add(room);
        entry.Property<int>(RoomMapping.Version).CurrentValue = 1;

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

    public Task<(Room Room, int Version)?> LoadRoomAsync(Guid roomId, CancellationToken cancellationToken = default)
        => RoomQueries.LoadRoomAsync(database, roomId, cancellationToken);
}
