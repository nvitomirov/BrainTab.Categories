using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Games;

public sealed class CategoryReviewMigrationTests
{
    [Test]
    public async Task ShortenCategoryReview_ChangesOnlyTheDefaultAcrossUpgradeAndRollback()
    {
        const string previous = "20261215212208_RoomLifecycle";
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(postgres.GetConnectionString()).Options;
        await using var db = new CategoriesDbContext(options);
        var migrator = db.GetService<IMigrator>();
        var roomId = Guid.NewGuid();
        await migrator.MigrateAsync(previous);
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO rooms (id, code, host_member_id, status, player_capacity, round_duration_ticks, version)
            VALUES ({roomId}, 'LEGACY', {Guid.NewGuid()}, 'InGame', 4, 900000000, 3);
            INSERT INTO rounds (id, room_id, round_number, started_at, ends_at, letter, review_duration_ticks)
            VALUES ({Guid.NewGuid()}, {roomId}, 1, now(), now() + interval '90 seconds', 'A', 270000000)
            """);

        await InsertRound(2);
        await migrator.MigrateAsync("20261218000000_ShortenCategoryReview");
        await InsertRound(3);
        (await Durations()).Should().Equal(27L, 20L, 15L);

        await migrator.MigrateAsync(previous);
        await InsertRound(4);
        (await Durations()).Should().Equal(27L, 20L, 15L, 20L);

        Task InsertRound(int number) => db.Database.ExecuteSqlAsync($"""
            INSERT INTO rounds (id, room_id, round_number, started_at, ends_at, letter)
            VALUES ({Guid.NewGuid()}, {roomId}, {number}, now(), now() + interval '90 seconds', 'A')
            """);

        Task<long[]> Durations() => db.Database.SqlQueryRaw<long>("""
            SELECT review_duration_ticks / 10000000 AS "Value" FROM rounds ORDER BY round_number
            """).ToArrayAsync();
    }
}
