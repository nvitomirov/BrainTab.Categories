using BrainTab.Categories.Domain.Participants;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

// No API host, workers, secrets or configurable database target.
var options = new DbContextOptionsBuilder<CategoriesDbContext>()
    .UseNpgsql("Host=/var/run/postgresql;Database=postgres;Username=categories_app;Pooling=false;Options=-c default_transaction_read_only=on")
    .Options;
await using var db = new CategoriesDbContext(options);
if (args is ["fixture-sql"])
{
    // Only the synthetic source database in the test harness executes this SQL.
    Console.Write(db.GetService<IMigrator>().GenerateScript());
    return 0;
}

var expected = db.Database.GetMigrations().ToArray();
if (expected.Length == 0 || !expected.SequenceEqual(await db.Database.GetAppliedMigrationsAsync()))
    return 2;

var participant = await db.Set<Participant>().AsNoTracking().FirstOrDefaultAsync();
var room = await db.Set<Room>().AsNoTracking().FirstOrDefaultAsync();
var round = await db.Set<Round>().AsNoTracking().FirstOrDefaultAsync();
if (participant is null && room is null && round is null)
    return 3;

Console.Write(expected[^1]);
return 0;
