using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests;

public class WorkerPollingTests
{
    [Test]
    public void DatabaseFreeHostReportsAllWorkersDisabled()
    {
        using var host = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
            b.UseSetting("BRAINTAB_POSTGRESQL", ""));
        var tracker = host.Services.GetRequiredService<WorkerHealthTracker>();
        foreach (var name in Enum.GetValues<WorkerName>())
            Assert.That(tracker[name].Read(), Is.EqualTo(new WorkerSnapshot(PollStatus.Disabled, null, false)));
    }

    [Test]
    public async Task RegisteredWorkersRecoverFromMissingSchemaAndKeepPollingEmptyTables()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var connection = postgres.GetConnectionString();
        using var host = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("BRAINTAB_POSTGRESQL", connection);
            b.UseSetting("RoomLifecycle:WorkerIntervalSeconds", "1");
        });
        var tracker = host.Services.GetRequiredService<WorkerHealthTracker>();
        var workers = Enum.GetValues<WorkerName>().Select(name => tracker[name]).ToArray();
        Assert.That(() => workers.All(w => w.Read() == new WorkerSnapshot(PollStatus.Failed, null, false)),
            Is.True.After(15000, 50));

        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connection).Options;
        await using var db = new CategoriesDbContext(options);
        await db.Database.MigrateAsync();
        Assert.That(() => workers.All(w => w.Read() is { Status: PollStatus.Idle, LastSuccess: not null }),
            Is.True.After(15000, 50));
        var first = workers.Select(w => w.Read().LastSuccess).ToArray();
        Assert.That(() => workers.Select((w, i) => w.Read().LastSuccess > first[i]).All(advanced => advanced),
            Is.True.After(15000, 50));

        await db.Database.ExecuteSqlRawAsync("ALTER TABLE outbox_messages RENAME TO offline_messages");
        var outbox = tracker[WorkerName.OutboxWorker];
        Assert.That(() => outbox.Read().Status, Is.EqualTo(PollStatus.Failed).After(15000, 50));
        var last = outbox.Read().LastSuccess;
        Assert.That(last, Is.Not.Null);
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE offline_messages RENAME TO outbox_messages");
        Assert.That(() => outbox.Read().LastSuccess > last, Is.True.After(15000, 50));
    }
}
