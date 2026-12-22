using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests;

public sealed class DeploymentDatabasePermissionsTests
{
    [Test]
    public async Task PermissionAuditDetectsDriftAndRollsBackProbes()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        await using var connection = new NpgsqlConnection(postgres.GetConnectionString());
        await connection.OpenAsync();
        async Task Execute(string sql)
        {
            await using var command = new NpgsqlCommand(sql, connection);
            await command.ExecuteNonQueryAsync();
        }

        await Execute("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
        await using var database = new CategoriesDbContext(new DbContextOptionsBuilder<CategoriesDbContext>()
            .UseNpgsql(connection).Options);
        await database.Database.MigrateAsync();
        await Execute("CREATE SEQUENCE public.game_sequence;");
        await Execute(await ReadSql("bootstrap.sql"));
        var audit = await ReadSql("verify-permissions.sql");
        await Execute(audit);
        await Execute(audit);

        async Task Reject(string change, string expected)
        {
            await Execute("BEGIN; " + change);
            PostgresException? failure = null;
            try
            {
                await Execute(audit);
            }
            catch (PostgresException error)
            {
                failure = error;
            }
            finally
            {
                await Execute("ROLLBACK");
            }
            Assert.That(failure?.MessageText ?? "Audit passed", Does.Contain(expected), change);
        }

        using (Assert.EnterMultipleScope())
        {
            await Reject("ALTER TABLE participants ENABLE ROW LEVEL SECURITY", "row-level security");
            await Reject("ALTER TABLE \"__EFMigrationsHistory\" ENABLE ROW LEVEL SECURITY", "row-level security");
            await Reject("DROP TABLE round_votes", "round_votes");
            await Reject("DROP TABLE round_votes; CREATE VIEW round_votes AS SELECT 1 AS id", "round_votes");

            // Keep the table count and migration history intact while hiding each EF table in turn.
            using var names = new NpgsqlCommandBuilder();
            foreach (var table in database.Model.GetRelationalModel().Tables)
            {
                var name = names.QuoteIdentifier(table.Name);
                await Reject($"ALTER TABLE public.{name} RENAME TO renamed_table", table.Name);
            }
        }

        await Reject("REVOKE UPDATE ON participants FROM categories_app", "table");
        await Reject("GRANT UPDATE(\"MigrationId\") ON \"__EFMigrationsHistory\" TO categories_app", "history");
        await Reject("GRANT CREATE ON DATABASE postgres TO categories_app", "creation");
        await Reject("GRANT CREATE ON SCHEMA public TO PUBLIC", "creation");
        await Reject("GRANT SELECT(id) ON participants TO anon", "Data API");
        await Reject("GRANT DELETE ON participants TO authenticated", "Data API");
        await Reject("GRANT USAGE ON SEQUENCE game_sequence TO service_role", "Data API");
        await Reject("GRANT UPDATE ON SEQUENCE game_sequence TO categories_app", "sequence");
        await Reject("ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE INSERT ON TABLES FROM categories_app", "table");
        await Reject("ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON SEQUENCES FROM categories_app", "sequence");
        await Reject("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO anon", "Data API");
        await Reject("GRANT authenticated TO categories_app", "role");
        await Reject("DROP TABLE \"__EFMigrationsHistory\"", "history");
        await using var check = new NpgsqlCommand("""
            SELECT to_regclass('public.categories_permission_probe') IS NULL
               AND to_regclass('public.categories_permission_probe_seq') IS NULL
            """, connection);
        Assert.That(await check.ExecuteScalarAsync(), Is.True);
    }

    private static Task<string> ReadSql(string file)
    {
        var root = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "BrainTab.Categories.sln"))) root = root.Parent;
        return File.ReadAllTextAsync(Path.Combine(root!.FullName, "deploy", "supabase", file));
    }

    [TestCase(false)]
    [TestCase(true)]
    public async Task RuntimeRoleCanUseMigratedDataButCannotChangeTheSchemaOrExposeTables(bool restrictedMigrator)
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var connectionString = postgres.GetConnectionString();
        await using var setup = new CategoriesDbContext(new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connectionString).Options);
        await setup.Database.ExecuteSqlRawAsync("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
        if (restrictedMigrator)
        {
            await setup.Database.ExecuteSqlRawAsync("""
                CREATE ROLE categories_migrator LOGIN CREATEROLE PASSWORD 'disposable-admin-password';
                ALTER DATABASE postgres OWNER TO categories_migrator;
                ALTER SCHEMA public OWNER TO categories_migrator;
                """);
            connectionString = new NpgsqlConnectionStringBuilder(connectionString)
            {
                Username = "categories_migrator", Password = "disposable-admin-password"
            }.ConnectionString;
        }
        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connectionString).Options;
        await using var database = new CategoriesDbContext(options);
        var script = await ReadSql("bootstrap.sql");
        await database.Database.ExecuteSqlRawAsync(script);
        await database.Database.MigrateAsync();
        await database.Database.ExecuteSqlRawAsync(script);
        await database.Database.ExecuteSqlRawAsync(await ReadSql("verify-permissions.sql"));
        await database.Database.ExecuteSqlRawAsync("CREATE TABLE public.future_record(id uuid PRIMARY KEY);");
        await database.Database.ExecuteSqlRawAsync("ALTER ROLE categories_app PASSWORD 'disposable-test-password';");

        var runtime = new NpgsqlConnectionStringBuilder(postgres.GetConnectionString())
        {
            Username = "categories_app", Password = "disposable-test-password"
        };
        await using var connection = new NpgsqlConnection(runtime.ConnectionString);
        await connection.OpenAsync();
        await using var query = new NpgsqlCommand("SELECT count(*) FROM participants", connection);
        Assert.That(await query.ExecuteScalarAsync(), Is.EqualTo(0L));
        await using var write = new NpgsqlCommand("INSERT INTO participants(id, nickname, avatar_key) VALUES (gen_random_uuid(), 'Runtime test', NULL)", connection);
        Assert.That(await write.ExecuteNonQueryAsync(), Is.EqualTo(1));
        var runtimeOptions = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(runtime.ConnectionString).Options;
        await using var runtimeDatabase = new CategoriesDbContext(runtimeOptions);
        Assert.That(await runtimeDatabase.Database.GetPendingMigrationsAsync(), Is.Empty);
        await using var ddl = new NpgsqlCommand("CREATE TABLE public.not_allowed(id int)", connection);
        Assert.ThrowsAsync<PostgresException>(async () => await ddl.ExecuteNonQueryAsync());
        await using var grants = new NpgsqlCommand("SELECT has_table_privilege('anon', 'participants', 'SELECT')", connection);
        Assert.That(await grants.ExecuteScalarAsync(), Is.False);
        await using var defaults = new NpgsqlCommand("SELECT has_table_privilege('categories_app', 'participants', 'INSERT')", connection);
        Assert.That(await defaults.ExecuteScalarAsync(), Is.True);
        await using var history = new NpgsqlCommand("SELECT has_table_privilege('categories_app', '\"__EFMigrationsHistory\"', 'DELETE')", connection);
        Assert.That(await history.ExecuteScalarAsync(), Is.False);
        await using var future = new NpgsqlCommand("SELECT has_table_privilege('categories_app', 'future_record', 'INSERT')", connection);
        Assert.That(await future.ExecuteScalarAsync(), Is.True);
        await using var futurePublic = new NpgsqlCommand("SELECT has_table_privilege('anon', 'future_record', 'SELECT')", connection);
        Assert.That(await futurePublic.ExecuteScalarAsync(), Is.False);
    }

    [Test]
    public async Task BootstrapRejectsAnExistingPrivilegedRuntimeRole()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        await using var database = new CategoriesDbContext(new DbContextOptionsBuilder<CategoriesDbContext>()
            .UseNpgsql(postgres.GetConnectionString()).Options);
        await database.Database.ExecuteSqlRawAsync("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE categories_app CREATEDB;");
        var script = await ReadSql("bootstrap.sql");
        Assert.ThrowsAsync<PostgresException>(async () => await database.Database.ExecuteSqlRawAsync(script));
    }
}
