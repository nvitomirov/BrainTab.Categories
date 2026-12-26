using System.Diagnostics;
using System.Net;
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
    public async Task ExistingReceiptReplaysBeforeAtAfterSyntheticBoundaryWithoutReapplyingDraft()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var connection = postgres.GetConnectionString();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connection).Options;
        await using var setup = new CategoriesDbContext(options);
        await setup.Database.MigrateAsync();
        var clock = new TestClock(DateTimeOffset.UtcNow);
        var issued = clock.Now;
        // A synthetic observation boundary only, never a configured replay period.
        var boundary = issued.AddSeconds(10);
        var command = new { commandId = Guid.NewGuid(), answer = "Niš" };
        string token, otherToken, receipt;
        Guid participant, otherParticipant;
        Game game;
        using (var app = new SessionApp(connection, clock))
        using (var anonymous = CreateClient(app))
        {
            (participant, token) = await CreateProfileAsync(anonymous, "Boundary host");
            (otherParticipant, otherToken) = await CreateProfileAsync(anonymous, "Boundary peer");
            using var host = CreateClient(app, token);
            using var guest = CreateClient(app, otherToken);
            game = await StartForAnswersAsync(host, guest);
            using var first = await host.PutAsJsonAsync(game.Answers + "/city", command);
            first.EnsureSuccessStatusCode();
            receipt = await first.Content.ReadAsStringAsync();
            clock.Now = issued.AddSeconds(1);
            using var newer = await host.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Rim" });
            newer.EnsureSuccessStatusCode();
        }

        // Recreate the API against the same disposable database and keep the same session.
        using var restarted = new SessionApp(connection, clock);
        using var owner = CreateClient(restarted, token);
        using var peer = CreateClient(restarted, otherToken);
        foreach (var point in new[] { boundary.AddMilliseconds(-1), boundary, boundary.AddMilliseconds(1) })
        {
            clock.Now = point;
            using var replay = await owner.PutAsJsonAsync(game.Answers + "/city", command);
            replay.EnsureSuccessStatusCode();
            Assert.That(await replay.Content.ReadAsStringAsync(), Is.EqualTo(receipt));
            var myRoom = await owner.GetFromJsonAsync<JsonElement>(game.Room);
            var peerRoom = await peer.GetFromJsonAsync<JsonElement>(game.Room);
            Assert.That(myRoom.GetProperty("round").GetProperty("myAnswers")[0].GetProperty("answer").GetString(), Is.EqualTo("Rim"));
            Assert.That(peerRoom.GetProperty("round").GetProperty("myAnswers").GetArrayLength(), Is.Zero);
        }
        using var conflict = await owner.PutAsJsonAsync(game.Answers + "/city", new { command.commandId, answer = "Different" });
        Assert.That(conflict.StatusCode, Is.EqualTo(HttpStatusCode.Conflict));
        using var separate = await peer.PutAsJsonAsync(game.Answers + "/city", new { command.commandId, answer = "Oslo" });
        separate.EnsureSuccessStatusCode();
        var separateResult = await separate.Content.ReadFromJsonAsync<JsonElement>();
        Assert.That(separateResult.GetProperty("answer").GetString(), Is.EqualTo("Oslo"));
        var ownerView = await owner.GetFromJsonAsync<JsonElement>(game.Room);
        Assert.That(ownerView.GetProperty("round").GetProperty("myAnswers")[0].GetProperty("answer").GetString(), Is.EqualTo("Rim"));
        var count = await setup.Database.SqlQuery<long>($"""
            SELECT count(*) AS "Value" FROM room_command_receipts
            WHERE participant_id = {participant} AND command_id = {command.commandId}
            """).SingleAsync();
        Assert.That(count, Is.EqualTo(1));
        var peerCount = await setup.Database.SqlQuery<long>($"""
            SELECT count(*) AS "Value" FROM room_command_receipts
            WHERE participant_id = {otherParticipant} AND command_id = {command.commandId}
            """).SingleAsync();
        Assert.That(peerCount, Is.EqualTo(1));
        TestContext.Progress.WriteLine("BE-28 current behavior: original receipt replayed immediately before, at and after the synthetic boundary; one receipt per participant, newer draft intact and distinct peer command scoped separately. No finite replay policy was enforced.");
    }

    [Test]
    public async Task OutboxPreviewAcrossContextsPreservesRowsAndExcludesProtectedCandidates()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(postgres.GetConnectionString()).Options;
        await using var db = new CategoriesDbContext(options);
        await db.Database.MigrateAsync();
        var cutoff = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.AddDays(-1).ToUnixTimeSeconds());
        var older = Guid.NewGuid();
        var recentOld = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at, processed_at, attempt_count, next_attempt_at, invalid_at)
            VALUES
              ({older}, 'GameStarted', jsonb_build_object(), {cutoff.AddDays(-2)}, {cutoff.AddSeconds(-2)}, 1, NULL, NULL),
              ({recentOld}, 'GameStarted', jsonb_build_object(), {cutoff.AddDays(-2)}, {cutoff.AddTicks(-10)}, 1, NULL, NULL),
              ({Guid.NewGuid()}, 'GameStarted', jsonb_build_object(), {cutoff.AddDays(-2)}, {cutoff}, 1, NULL, NULL),
              ({Guid.NewGuid()}, 'GameStarted', jsonb_build_object(), {cutoff.AddDays(-2)}, {cutoff.AddTicks(10)}, 1, NULL, NULL),
              ({Guid.NewGuid()}, 'GameStarted', jsonb_build_object(), {cutoff.AddDays(-2)}, NULL, 0, NULL, NULL),
              ({Guid.NewGuid()}, 'GameStarted', jsonb_build_object(), {cutoff.AddDays(-2)}, {cutoff.AddSeconds(-4)}, 1, {cutoff.AddDays(2)}, NULL),
              ({Guid.NewGuid()}, 'GameStarted', jsonb_build_object(), {cutoff.AddDays(-2)}, {cutoff.AddSeconds(-3)}, 1, NULL, {cutoff.AddSeconds(-1)})
            """);
        const string rows = "SELECT to_jsonb(m)::text AS \"Value\" FROM outbox_messages m ORDER BY id";
        var before = await db.Database.SqlQueryRaw<string>(rows).ToArrayAsync();
        Assert.That(before, Has.Length.EqualTo(7));
        var started = Stopwatch.GetTimestamp();
        var count = await OutboxRetention.PreviewAsync(db, cutoff, CancellationToken.None);
        Assert.That(count, Is.EqualTo(2));
        // Read the same candidate ordering as the existing batch SQL; no application
        // deletion or write operation is performed by this characterization.
        async Task<Guid[]> Ordered(CategoriesDbContext context) => await context.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM outbox_messages
            WHERE processed_at < {cutoff} AND next_attempt_at IS NULL AND invalid_at IS NULL
            ORDER BY processed_at, id
            """).ToArrayAsync();
        await using (var transaction = await db.Database.BeginTransactionAsync())
        {
            Assert.That(await Ordered(db), Is.EqualTo(new[] { older, recentOld }));
            await transaction.RollbackAsync();
        }
        await using var resumed = new CategoriesDbContext(options);
        Assert.That(await OutboxRetention.PreviewAsync(resumed, cutoff, CancellationToken.None), Is.EqualTo(count));
        Assert.That(await Ordered(resumed), Is.EqualTo(new[] { older, recentOld }));
        Assert.That(await resumed.Database.SqlQueryRaw<string>(rows).ToArrayAsync(), Is.EqualTo(before));
        TestContext.Progress.WriteLine($"BE-28 preview expected=2 actual={count}; protected=5; removed=0; context recreation matched ordering; elapsedMs={Stopwatch.GetElapsedTime(started).TotalMilliseconds:F1}");
    }
}
