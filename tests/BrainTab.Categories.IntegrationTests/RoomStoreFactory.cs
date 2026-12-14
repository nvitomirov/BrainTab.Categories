using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Commands;
using BrainTab.Categories.Infrastructure.Persistence.Games;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;

namespace BrainTab.Categories.IntegrationTests;

internal static class RoomStoreFactory
{
    internal static RoomStore Create(CategoriesDbContext database)
        => new(database, new CommandExecutor(database), new GameStore(database), TimeProvider.System);
}
