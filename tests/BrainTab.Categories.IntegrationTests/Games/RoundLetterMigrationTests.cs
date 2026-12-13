using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Games;

public sealed class RoundLetterMigrationTests
{
    [Test]
    public async Task Migration_BackfillsExistingRoundsAndRemovesTheTemporaryDefault()
    {
        const string previous = "20261212202116_ChangeRoomVersionToInt32";
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(postgres.GetConnectionString()).Options;
        await using var db = new CategoriesDbContext(options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(previous);
        var roomId = Guid.NewGuid();
        var roundId = Guid.NewGuid();
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO rooms (id, code, host_member_id, status, player_capacity, round_duration_ticks, version)
            VALUES ({roomId}, 'LEGACY', {Guid.NewGuid()}, 'InGame', 4, 900000000, 3);
            INSERT INTO rounds (id, room_id, round_number, started_at, ends_at)
            VALUES ({roundId}, {roomId}, 1, now(), now() + interval '90 seconds')
            """);

        await migrator.MigrateAsync();
        (await db.Set<Round>().Select(round => round.Letter).SingleAsync()).Should().Be("A");
        (await db.Database.SqlQueryRaw<bool>("""
            SELECT column_default IS NULL AND is_nullable = 'NO' AS "Value"
            FROM information_schema.columns WHERE table_name = 'rounds' AND column_name = 'letter'
            """).SingleAsync()).Should().BeTrue();

        await migrator.MigrateAsync(previous);
        (await db.Database.SqlQueryRaw<Guid>("""SELECT id AS "Value" FROM rounds""").SingleAsync()).Should().Be(roundId);
    }
}
