using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;
using BrainTab.Scattegories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using NUnit.Framework;

namespace BrainTab.Scattegories.Infrastructure.UnitTests.Persistence;

public class ScattegoriesDbContextTests
{
    [TestCase(typeof(Room), "rooms")]
    [TestCase(typeof(RoomMember), "room_members")]
    [TestCase(typeof(RoomColumn), "room_columns")]
    [TestCase(typeof(Round), "rounds")]
    [TestCase(typeof(RoundCategory), "round_categories")]
    [TestCase(typeof(RoundSubmission), "round_submissions")]
    public void Model_MapsDomainTypesToTheirTables(Type domainType, string table)
    {
        using var db = CreateContext();

        var mapping = db.Model.GetEntityTypes().Should()
            .ContainSingle(entity => entity.ClrType == domainType).Which;

        mapping.GetTableName().Should().Be(table);
    }

    [Test]
    public void Model_MapsRoomVersionAsAShadowProperty()
    {
        using var db = CreateContext();

        var version = db.Model.FindEntityType(typeof(Room))?.FindProperty("Version");

        version.Should().NotBeNull();
        version!.IsShadowProperty().Should().BeTrue();
        version.GetColumnName(StoreObjectIdentifier.Table("rooms", null)).Should().Be("version");
    }

    [Test]
    public void Migrations_IncludeRoundStartSnapshotAndMatchTheModel()
    {
        using var db = CreateContext();

        db.Database.GetMigrations().Should().Contain("20261206191100_AddOutboxRetryState");
        db.Database.GetMigrations().Should().Contain("20261207120000_AddRoundStartSnapshot");
        db.Database.HasPendingModelChanges().Should().BeFalse();
    }

    private static ScattegoriesDbContext CreateContext()
        => new(new DbContextOptionsBuilder<ScattegoriesDbContext>().UseNpgsql().Options);
}
