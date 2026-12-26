using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [Test]
    public async Task MeasureLiveGameTablesAndReplayAfterPreviewAndProcessedBatchOnDisposableDatabase()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var connection = postgres.GetConnectionString();
        await using var db = new CategoriesDbContext(
            new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connection).Options);
        await db.Database.MigrateAsync();
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = new SessionApp(connection, clock);
        using var anon = CreateClient(app);

        Task<List<TableSample>> Sample() => db.Database.SqlQueryRaw<TableSample>("""
            SELECT 'sessions' AS "Kind", count(*) AS "Rows", COALESCE(sum(pg_column_size(s)), 0) AS "Bytes"
                FROM participant_sessions s
            UNION ALL SELECT 'rooms', count(*), COALESCE(sum(pg_column_size(r)), 0) FROM rooms r
            UNION ALL SELECT 'members', count(*), COALESCE(sum(pg_column_size(m)), 0) FROM room_members m
            UNION ALL SELECT 'rounds', count(*), COALESCE(sum(pg_column_size(g)), 0) FROM rounds g
            UNION ALL SELECT 'receipts', count(*), COALESCE(sum(pg_column_size(c)), 0) FROM room_command_receipts c
            UNION ALL SELECT 'outbox', count(*), COALESCE(sum(pg_column_size(o)), 0) FROM outbox_messages o
            ORDER BY "Kind"
            """).ToListAsync();
        var empty = await Sample();
        Assert.That(empty, Has.Count.EqualTo(6));
        Assert.That(empty.All(s => s.Rows == 0 && s.Bytes == 0), Is.True);

        using var host = CreateClient(app, (await CreateProfileAsync(anon, "Host")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anon, "Guest")).Token);
        var room = await CreateRoomAsync(host, new { commandId = Guid.NewGuid() });
        var code = room.GetProperty("roomCode").GetString()!;
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        var request = new { commandId = Guid.NewGuid() };
        var url = "/api/rooms/" + code;
        using var first = await host.PostAsJsonAsync(url + "/start", request);
        first.EnsureSuccessStatusCode();
        var live = await Sample();
        foreach (var row in live)
        {
            Assert.That(row.Rows, Is.Positive, row.Kind);
            Assert.That(row.Bytes, Is.Positive, row.Kind);
            TestContext.Progress.WriteLine($"{row.Kind} rows={row.Rows} logicalBytes={row.Bytes}");
        }
        Assert.That(live.Single(s => s.Kind == "receipts").Rows, Is.GreaterThanOrEqualTo(3));
        // A separate, already delivered message predates the active game.
        // Use the database timestamp precision to exercise the exclusive cutoff.
        var cutoff = DateTimeOffset.FromUnixTimeSeconds(clock.Now.AddDays(-1).ToUnixTimeSeconds());
        var id = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at, processed_at)
            VALUES ({id}, 'GameStarted', jsonb_build_object(), {cutoff.AddSeconds(-2)}, {cutoff.AddTicks(-10)})
            """);
        Assert.That(await OutboxRetention.PreviewAsync(db, cutoff.AddTicks(-10), CancellationToken.None), Is.Zero);
        Assert.That(await OutboxRetention.PreviewAsync(db, cutoff, CancellationToken.None), Is.EqualTo(1));
        Assert.That((await Sample()).Single(s => s.Kind == "outbox").Rows,
            Is.EqualTo(live.Single(s => s.Kind == "outbox").Rows + 1));
        await using (var transaction = await db.Database.BeginTransactionAsync())
        {
            var interrupted = await OutboxRetention.ProcessBatchAsync(db, cutoff, 1, CancellationToken.None);
            Assert.That(interrupted.Rows, Is.EqualTo(1));
            await transaction.RollbackAsync();
        }
        await using (var resumed = new CategoriesDbContext(
            new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connection).Options))
        {
            Assert.That(await OutboxRetention.PreviewAsync(resumed, cutoff, CancellationToken.None), Is.EqualTo(1));
            var batch = await OutboxRetention.ProcessBatchAsync(resumed, cutoff, 1, CancellationToken.None);
            Assert.That(batch.Rows, Is.EqualTo(1));
            Assert.That(batch.Duration, Is.GreaterThanOrEqualTo(TimeSpan.Zero));
            TestContext.Progress.WriteLine($"Processed rows={batch.Rows} durationMs={batch.Duration.TotalMilliseconds}");
            Assert.That(await OutboxRetention.PreviewAsync(resumed, cutoff, CancellationToken.None), Is.Zero);
        }
        using var replay = await host.PostAsJsonAsync(url + "/start", request);
        replay.EnsureSuccessStatusCode();
        Assert.That(await replay.Content.ReadAsStringAsync(), Is.EqualTo(await first.Content.ReadAsStringAsync()));
        var current = await guest.GetFromJsonAsync<JsonElement>(url);
        Assert.That(current.GetProperty("phase").GetString(), Is.EqualTo("answering"));
        // Outbox delivery may change the size of a row concurrently. Counts must stay fixed.
        Assert.That((await Sample()).Select(s => (s.Kind, s.Rows)), Is.EqualTo(live.Select(s => (s.Kind, s.Rows))));
    }

    private sealed record TableSample(string Kind, long Rows, long Bytes);
}
