using BrainTab.Categories.Domain.Participants;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence;

public class CategoriesDbContextTests
{
    [Test]
    public void RoundLetter_StoresCatalogEntriesIncludingDigraphsAndTrigraphs()
    {
        using var db = CreateContext();
        var letter = db.Model.FindEntityType(typeof(Round))!.FindProperty("Letter");
        letter.Should().NotBeNull();
        letter!.GetColumnType().Should().Be("text");
        letter.IsNullable.Should().BeFalse();
    }

    [TestCase(typeof(Room), "rooms")]
    [TestCase(typeof(RoomMember), "room_members")]
    [TestCase(typeof(RoomColumn), "room_columns")]
    [TestCase(typeof(Round), "rounds")]
    [TestCase(typeof(RoundCategory), "round_categories")]
    [TestCase(typeof(RoundSubmission), "round_submissions")]
    [TestCase(typeof(Participant), "participants")]
    [TestCase(typeof(ParticipantSession), "participant_sessions")]
    public void Model_MapsDomainTypesToTheirTables(Type domainType, string table)
    {
        using var db = CreateContext();

        var mapping = db.Model.GetEntityTypes().Should()
            .ContainSingle(entity => entity.ClrType == domainType).Which;

        mapping.GetTableName().Should().Be(table);
    }

    [Test]
    public void Model_MapsTheSessionHashParticipantAndExpiration()
    {
        using var db = CreateContext();
        var session = db.Model.FindEntityType(typeof(ParticipantSession))!;
        var table = StoreObjectIdentifier.Table("participant_sessions", null);
        var expiration = session.FindProperty(nameof(ParticipantSession.ExpiresAt))!;
        var hash = session.FindProperty(nameof(ParticipantSession.TokenHash))!;
        var participant = session.FindProperty(nameof(ParticipantSession.ParticipantId))!;

        expiration.GetColumnName(table).Should().Be("expires_at");
        expiration.GetColumnType().Should().Be("timestamp with time zone");
        hash.GetColumnName(table).Should().Be("token_hash");
        hash.IsNullable.Should().BeFalse();
        session.GetIndexes().Should().ContainSingle(index => index.Properties.Count == 1 && index.Properties[0] == hash)
            .Which.IsUnique.Should().BeTrue();
        participant.GetColumnName(table).Should().Be("participant_id");
        var foreignKey = session.GetForeignKeys().Should().ContainSingle().Which;
        foreignKey.Properties.Should().Equal(participant);
        foreignKey.PrincipalEntityType.ClrType.Should().Be(typeof(Participant));
        foreignKey.IsRequired.Should().BeTrue();
    }

    [Test]
    public void Model_MapsRoomVersionAsAShadowProperty()
    {
        using var db = CreateContext();

        var version = db.Model.FindEntityType(typeof(Room))?.FindProperty("Version");

        version.Should().NotBeNull();
        version!.IsShadowProperty().Should().BeTrue();
        version.ClrType.Should().Be(typeof(int));
        version.GetColumnType().Should().Be("integer");
        version.GetColumnName(StoreObjectIdentifier.Table("rooms", null)).Should().Be("version");
    }

    [Test]
    public void RoomCommands_AreUniquePerParticipantAndCommand()
    {
        using var db = CreateContext();
        var receipt = db.Model.GetEntityTypes().Should().ContainSingle(entity =>
            entity.GetTableName() == "room_command_receipts").Which;
        receipt.FindPrimaryKey()!.Properties.Select(p => p.Name).Should().Equal("ParticipantId", "CommandId");
        receipt.FindProperty("CommandId")!.ClrType.Should().Be(typeof(Guid));
        receipt.FindProperty("CommandId")!.GetColumnType().Should().Be("uuid");
    }

    [Test]
    public void Migrations_IncludeRoundStartSnapshotAndMatchTheModel()
    {
        using var db = CreateContext();

        db.Database.GetMigrations().Should().Contain("20261206191100_AddOutboxRetryState");
        db.Database.GetMigrations().Should().Contain("20261207120000_AddRoundStartSnapshot");
        db.Database.HasPendingModelChanges().Should().BeFalse();
    }

    private static CategoriesDbContext CreateContext()
        => new(new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql().Options);
}
