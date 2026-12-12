using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Games;

public sealed class RoomVersionMigrationTests
{
    private const string PreviousMigration = "20261212191608_AddRoomCommandReceipts";

    [Test]
    public async Task RoomVersionMigration_RejectsOutOfRangeValuesAndPreservesDataInBothDirections()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(postgres.GetConnectionString()).Options;
        await using var db = new CategoriesDbContext(options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(PreviousMigration);
        var id = Guid.NewGuid();
        const long tooLarge = (long)int.MaxValue + 1;
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO rooms (id, code, host_member_id, status, player_capacity, round_duration_ticks, version)
            VALUES ({id}, 'INT321', {Guid.NewGuid()}, 'Lobby', 4, 900000000, {tooLarge})
            """);

        Func<Task> migrate = () => migrator.MigrateAsync();
        (await migrate.Should().ThrowAsync<PostgresException>()).Which.SqlState
            .Should().Be(PostgresErrorCodes.NumericValueOutOfRange);
        (await ReadTypeAsync(db)).Should().Be("bigint");
        (await ReadVersionAsync(db)).Should().Be(tooLarge);

        await db.Database.ExecuteSqlAsync($"UPDATE rooms SET version = {int.MaxValue} WHERE id = {id}");
        await migrator.MigrateAsync();
        (await ReadTypeAsync(db)).Should().Be("integer");
        (await ReadVersionAsync(db)).Should().Be(int.MaxValue);

        await migrator.MigrateAsync(PreviousMigration);
        (await ReadTypeAsync(db)).Should().Be("bigint");
        (await ReadVersionAsync(db)).Should().Be(int.MaxValue);
    }

    private static Task<string> ReadTypeAsync(CategoriesDbContext db)
        => db.Database.SqlQueryRaw<string>("""SELECT pg_typeof(version)::text AS "Value" FROM rooms""").SingleAsync();

    private static Task<long> ReadVersionAsync(CategoriesDbContext db)
        => db.Database.SqlQueryRaw<long>("""SELECT version::bigint AS "Value" FROM rooms""").SingleAsync();
}
