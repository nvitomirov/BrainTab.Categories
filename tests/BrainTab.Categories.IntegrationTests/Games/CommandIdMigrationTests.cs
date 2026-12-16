using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Games;

public sealed class CommandIdMigrationTests
{
    [Test]
    public async Task Migration_PreservesUuidReceiptsAndRestoresLegacyKeysOnRollback()
    {
        const string previous = "20261213165557_AddRoundLetter";
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(postgres.GetConnectionString()).Options;
        await using var db = new CategoriesDbContext(options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(previous);
        var player = Guid.NewGuid();
        var id = Guid.Parse("a3539eba-79d3-4802-8826-c27d521200c9");
        const string result = "{}";
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO participants (id, nickname) VALUES ({player}, 'Ana');
            INSERT INTO room_command_receipts (participant_id, command_id, request_hash, result)
            VALUES ({player}, {id.ToString()}, 'valid', {result}::jsonb),
                   ({player}, 'join', 'legacy', {result}::jsonb),
                   ({player}, {id.ToString().ToUpperInvariant()}, 'duplicate', {result}::jsonb)
            """);

        await migrator.MigrateAsync();
        (await db.Database.SqlQueryRaw<string>("""
            SELECT pg_typeof(command_id)::text AS "Value" FROM room_command_receipts WHERE request_hash = 'valid'
            """).SingleAsync()).Should().Be("uuid");
        (await db.Database.SqlQueryRaw<Guid>("""
            SELECT command_id AS "Value" FROM room_command_receipts WHERE request_hash = 'valid'
            """).SingleAsync()).Should().Be(id);

        await migrator.MigrateAsync(previous);
        (await db.Database.SqlQueryRaw<string>("""
            SELECT command_id AS "Value" FROM room_command_receipts ORDER BY request_hash
            """).ToListAsync()).Should().Equal(id.ToString().ToUpperInvariant(), "join", id.ToString());
    }
}
