using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Games;

public sealed class GameLanguageMigrationTests
{
    [Test]
    public async Task UpgradePreservesLegacyLettersAndLabels()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(postgres.GetConnectionString()).Options;
        await using var db = new CategoriesDbContext(options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("20261218000000_ShortenCategoryReview");
        var roomId = Guid.NewGuid();
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO rooms (id, code, host_member_id, status, player_capacity, round_duration_ticks, version)
            VALUES ({roomId}, 'LEGACY', {Guid.NewGuid()}, 'InGame', 4, 900000000, 3);
            INSERT INTO room_columns (id, room_id, column_key, label, position)
            VALUES ({Guid.NewGuid()}, {roomId}, 'city', 'Mesto', 0);
            INSERT INTO rounds (id, room_id, round_number, started_at, ends_at, letter)
            VALUES ({Guid.NewGuid()}, {roomId}, 1, now(), now() + interval '90 seconds', 'Lj')
            """);

        await migrator.MigrateAsync();
        var result = await db.Database.SqlQueryRaw<string>("""
            SELECT game_language || '/' || label || '/' || letter AS "Value"
            FROM rooms r JOIN room_columns c ON c.room_id = r.id JOIN rounds d ON d.room_id = r.id
            """).SingleAsync();
        result.Should().Be("sr-Latn/Mesto/Lj");
        var letters = await db.Database.SqlQueryRaw<string>("""
            SELECT array_to_string(alphabet, ' ') AS "Value" FROM rooms WHERE code = 'LEGACY'
            """).SingleAsync();
        letters.Should().Be("A B C Č Ć D Dž Đ E F G H I J K L Lj M N Nj O P R S Š T U V Z Ž");
    }
}
