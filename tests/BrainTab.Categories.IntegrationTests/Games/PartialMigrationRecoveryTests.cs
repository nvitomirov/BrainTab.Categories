using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Games;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Games;

public sealed class PartialMigrationRecoveryTests
{
    [Test]
    public async Task RecoverForwardFromCommittedPrefixAndFailedCatalogMigration()
    {
        const string source = "20261218000000_ShortenCategoryReview";
        const string committed = "20261221100341_AddRoomGameLanguage";
        const string failed = "20261221133312_GameLanguageCatalog";
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var ownerOptions = new DbContextOptionsBuilder<CategoriesDbContext>()
            .UseNpgsql(postgres.GetConnectionString()).Options;
        await using var owner = new CategoriesDbContext(ownerOptions);
        await owner.Database.ExecuteSqlRawAsync("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
        var bootstrap = await ReadSql("bootstrap.sql");
        await owner.Database.ExecuteSqlRawAsync(bootstrap);
        await owner.GetService<IMigrator>().MigrateAsync(source);

        var roomId = Guid.NewGuid();
        var roundId = Guid.NewGuid();
        var memberId = Guid.NewGuid();
        await owner.Database.ExecuteSqlAsync($"""
            INSERT INTO rooms (id, code, host_member_id, status, player_capacity, round_duration_ticks, version)
            VALUES ({roomId}, 'LEGACY', {memberId}, 'Finished', 4, 900000000, 3);
            INSERT INTO room_columns (id, room_id, column_key, label, position)
            VALUES ({Guid.NewGuid()}, {roomId}, 'city', 'Mesto', 0);
            INSERT INTO rounds (id, room_id, round_number, started_at, ends_at, letter, scored_at)
            VALUES ({roundId}, {roomId}, 1, now(), now() + interval '90 seconds', 'Lj', now());
            INSERT INTO round_player_results (round_id, member_id, total_score, rank, calculated_at)
            VALUES ({roundId}, {memberId}, 10, 1, now());
            INSERT INTO round_answer_results (round_id, member_id, category_key, answer, points, reason, rejection_votes, eligible_voters)
            VALUES ({roundId}, {memberId}, 'city', 'Ljubovija', 10, 0, 0, 1);
            """);
        var original = await ResultSnapshot(owner);
        var sourceHistory = (await owner.Database.GetAppliedMigrationsAsync()).ToArray();
        Assert.That(sourceHistory.Last(), Is.EqualTo(source));

        // Reproduce an interruption after one independently committed migration.
        await owner.GetService<IMigrator>().MigrateAsync(committed);
        var expectedPrefix = sourceHistory.Append(committed).ToArray();
        Assert.That(await owner.Database.GetAppliedMigrationsAsync(), Is.EqualTo(expectedPrefix));
        // Synthetic conflicting object exists only in this disposable container.
        // The next real migration attempts to create this table and must fail.
        await owner.Database.ExecuteSqlRawAsync("CREATE TABLE default_categories (rehearsal_marker integer);");
        var recovery = Stopwatch.StartNew();
        await using (var candidate = new CategoriesDbContext(ownerOptions))
        {
            var error = Assert.ThrowsAsync<PostgresException>(async () =>
                await candidate.GetService<IMigrator>().MigrateAsync());
            Assert.That(error!.SqlState, Is.EqualTo(PostgresErrorCodes.DuplicateTable));
        }

        // Reopen the database as an operator would; do not trust an in-memory migration count.
        await using var inspection = new CategoriesDbContext(ownerOptions);
        Assert.That(await inspection.Database.GetAppliedMigrationsAsync(), Is.EqualTo(expectedPrefix));
        Assert.That(await inspection.Database.GetPendingMigrationsAsync(), Does.Contain(failed));
        Assert.That(await ResultSnapshot(inspection), Is.EqualTo(original));
        var rolledBackColumn = await inspection.Database.SqlQueryRaw<bool>("""
            SELECT NOT EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'rooms' AND column_name = 'alphabet') AS "Value"
            """).SingleAsync();
        Assert.That(rolledBackColumn, Is.True);

        await inspection.Database.ExecuteSqlRawAsync(bootstrap);
        const string runtimePassword = "disposable-test-password";
        // This fixed test value is scoped to a newly created disposable database.
        await inspection.Database.ExecuteSqlRawAsync("ALTER ROLE categories_app PASSWORD 'disposable-test-password';");
        var runtimeOptions = new DbContextOptionsBuilder<CategoriesDbContext>()
            .UseNpgsql(new NpgsqlConnectionStringBuilder(postgres.GetConnectionString())
            {
                Username = "categories_app",
                Password = runtimePassword
            }.ConnectionString).Options;
        await using (var previousShape = new CategoriesDbContext(runtimeOptions))
        {
            Assert.That(await ResultSnapshot(previousShape), Is.EqualTo(original));
            // Probe the pre-catalog writer shape transactionally; this is not a previous API binary.
            await using var probe = await previousShape.Database.BeginTransactionAsync();
            Assert.That(await previousShape.Database.ExecuteSqlAsync($"""
                INSERT INTO rooms (id, code, host_member_id, status, player_capacity, round_duration_ticks, version)
                VALUES ({Guid.NewGuid()}, 'PROBE', {Guid.NewGuid()}, 'Lobby', 4, 900000000, 1)
                """), Is.EqualTo(1));
            await probe.RollbackAsync();
        }

        var previousApi = Environment.GetEnvironmentVariable("DEP07_PREVIOUS_API");
        if (!string.IsNullOrWhiteSpace(previousApi))
        {
            await CheckPreviousApi(previousApi, postgres.GetConnectionString(), runtimePassword);
            Assert.That(await ResultSnapshot(inspection), Is.EqualTo(original));
            Assert.That(await inspection.Database.GetAppliedMigrationsAsync(), Is.EqualTo(expectedPrefix));
        }
        else
        {
            TestContext.Progress.WriteLine("DEP-07: actual historical API check belongs to the dedicated partial-migration workflow; not run in this invocation.");
        }

        // Correct the synthetic cause forward, not the migration history. Never invoke EF Down.
        // Rename preserves the conflicting object rather than dropping or overwriting data.
        await inspection.Database.ExecuteSqlRawAsync("ALTER TABLE default_categories RENAME TO rehearsal_conflict;");
        await inspection.GetService<IMigrator>().MigrateAsync();
        await inspection.Database.ExecuteSqlRawAsync("DROP TABLE rehearsal_conflict;");
        await inspection.Database.ExecuteSqlRawAsync(bootstrap);
        await inspection.Database.ExecuteSqlRawAsync(await ReadSql("verify-permissions.sql"));
        var expected = inspection.Database.GetMigrations().ToArray();
        Assert.That(await inspection.Database.GetAppliedMigrationsAsync(), Is.EqualTo(expected));
        Assert.That(await inspection.Database.GetPendingMigrationsAsync(), Is.Empty);

        await using var runtime = new CategoriesDbContext(runtimeOptions);
        Assert.That(await ResultSnapshot(runtime), Is.EqualTo(original));
        var room = TestGame.CreateRoom(Guid.NewGuid(), Guid.NewGuid().ToString("N"));
        room.Join(Guid.NewGuid());
        foreach (var member in room.Members)
            await runtime.Database.ExecuteSqlAsync($"INSERT INTO participants (id, nickname) VALUES ({member.ParticipantId}, 'Rehearsal player')");
        await RoomStoreFactory.Create(runtime).AddRoomAsync(room);
        var started = await new StartGameHandler().HandleAsync(new GameStore(runtime), room.Id,
            room.HostMemberId, DateTimeOffset.UtcNow);
        var number = await runtime.Database.SqlQuery<int>($"""
            SELECT round_number AS "Value" FROM rounds WHERE id = {started.FirstRound.Id}
            """).SingleAsync();
        Assert.That(number, Is.EqualTo(1));
        Assert.That(await ResultSnapshot(runtime), Is.EqualTo(original));
        recovery.Stop();
        TestContext.Progress.WriteLine($"DEP-07: committed={committed}; failed={failed}; final={expected.Last()}; forward rehearsal durationMs={recovery.ElapsedMilliseconds}; prior SQL shape and existing scores verified; new game started.");
    }

    private static async Task CheckPreviousApi(string assembly, string ownerConnection, string password)
    {
        const string revision = "889664f804a2d62a1db721ec3d2abb013d3b6f7b";
        Assert.That(File.Exists(assembly), Is.True);
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        var start = new ProcessStartInfo("dotnet")
        {
            WorkingDirectory = Path.GetDirectoryName(assembly)!,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        start.ArgumentList.Add(assembly);
        start.Environment["ASPNETCORE_URLS"] = $"http://127.0.0.1:{port}";
        start.Environment["ASPNETCORE_ENVIRONMENT"] = "Production";
        start.Environment["BRAINTAB_BUILD_REVISION"] = revision;
        start.Environment["Deployment__RequireDatabase"] = "true";
        start.Environment["BRAINTAB_POSTGRESQL"] = new NpgsqlConnectionStringBuilder(ownerConnection)
        {
            Username = "categories_app",
            Password = password
        }.ConnectionString;
        start.Environment.Remove("BRAINTAB_POSTGRES_PASSWORD");
        using var process = Process.Start(start)!;
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        try
        {
            using var handler = new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false, UseProxy = false };
            using var client = new HttpClient(handler)
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
                Timeout = TimeSpan.FromSeconds(5)
            };
            var startup = Stopwatch.StartNew();
            var ready = false;
            while (startup.Elapsed < TimeSpan.FromSeconds(45) && !process.HasExited)
            {
                try
                {
                    using var health = await client.GetAsync("/api/health/ready");
                    if (health.IsSuccessStatusCode)
                    {
                        using var json = JsonDocument.Parse(await health.Content.ReadAsStringAsync());
                        ready = json.RootElement.GetProperty("status").GetString() == "ready" &&
                            json.RootElement.GetProperty("revision").GetString() == revision;
                        if (ready) break;
                    }
                }
                catch (HttpRequestException) { }
                catch (TaskCanceledException) { }
                await Task.Delay(250);
            }
            Assert.That(ready, Is.True, "The historical API must become ready on the committed prefix.");

            using var profile = await client.PostAsJsonAsync("/api/profile", new { nickname = "Recovery probe", avatar = "fox" });
            Assert.That(profile.IsSuccessStatusCode, Is.True);
            var cookie = profile.Headers.GetValues("Set-Cookie")
                .Single(value => value.StartsWith("__Host-braintab-session=", StringComparison.Ordinal)).Split(';', 2)[0];
            client.DefaultRequestHeaders.Add("Cookie", cookie);
            client.DefaultRequestHeaders.Add("X-Game-Tab", Guid.NewGuid().ToString());
            using var create = await client.PostAsJsonAsync("/api/rooms", new
            {
                commandId = Guid.NewGuid(),
                configuration = new
                {
                    playerCapacity = 2,
                    roundDurationSeconds = 90,
                    columns = new[] { new { id = "city", name = "City" } }
                }
            });
            Assert.That(create.IsSuccessStatusCode, Is.True, "The historical API must be able to create a room.");
            using var created = JsonDocument.Parse(await create.Content.ReadAsStringAsync());
            var code = created.RootElement.GetProperty("snapshot").GetProperty("roomCode").GetString();
            Assert.That(code, Is.Not.Empty);
            using var read = await client.GetAsync("/api/rooms/" + code);
            Assert.That(read.IsSuccessStatusCode, Is.True, "The historical API must be able to read its room.");
            TestContext.Progress.WriteLine($"DEP-07: historical API {revision} ready, create and read passed on the committed migration prefix.");
        }
        finally
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync();
            // Drain without publishing application output, session details, or credentials.
            await stdout;
            await stderr;
        }
    }

    private static Task<string> ResultSnapshot(CategoriesDbContext db) =>
        db.Database.SqlQueryRaw<string>("""
            SELECT concat_ws('/', p.total_score, p.rank, a.category_key, a.answer, a.points,
                a.reason, a.rejection_votes, a.eligible_voters) AS "Value"
            FROM round_player_results p JOIN round_answer_results a
            ON p.round_id = a.round_id AND p.member_id = a.member_id
            """).SingleAsync();

    private static Task<string> ReadSql(string file)
    {
        var root = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "BrainTab.Categories.sln"))) root = root.Parent;
        return File.ReadAllTextAsync(Path.Combine(root!.FullName, "deploy", "supabase", file));
    }
}
