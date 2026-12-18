using BrainTab.Categories.Domain.Rooms;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Domain.UnitTests.Rooms;

public class RoomConfigurationTests
{
    [TestCase("", "City")]
    [TestCase("city", " ")]
    [TestCase("country", "Other")]
    public void Create_RejectsBlankOrDuplicateColumns(string key, string label)
    {
        Action create = () => RoomConfiguration.Create(columns: [new("country", "Country"), new(key, label)]);

        create.Should().Throw<ArgumentException>().WithParameterName("columns");
    }

    [Test]
    public void Create_RequiresAtLeastOneColumn()
    {
        Action create = () => RoomConfiguration.Create(columns: []);

        create.Should().Throw<ArgumentException>().WithParameterName("columns");
    }

    [Test]
    public void Create_SetsFifteenSecondsForReviewingEachCategory()
    {
        var configuration = RoomConfiguration.Create();

        configuration.ReviewDurationPerCategory.Should().Be(TimeSpan.FromSeconds(15));
    }

    [Test]
    public void Create_DefaultsRoundDurationToNinetySeconds()
    {
        var configuration = RoomConfiguration.Create();

        configuration.RoundDuration.Should().Be(TimeSpan.FromSeconds(90));
    }

    [TestCase(30)]
    [TestCase(60)]
    [TestCase(300)]
    public void Create_UsesTheSelectedRoundDuration(int seconds)
    {
        var roundDuration = TimeSpan.FromSeconds(seconds);

        var configuration = RoomConfiguration.Create(roundDuration: roundDuration);

        configuration.RoundDuration.Should().Be(roundDuration);
    }

    [TestCase(29)]
    [TestCase(301)]
    public void Create_RejectsRoundDurationOutsideTheAllowedRange(int seconds)
    {
        var roundDuration = TimeSpan.FromSeconds(seconds);

        Action create = () => RoomConfiguration.Create(roundDuration: roundDuration);

        create.Should().Throw<ArgumentOutOfRangeException>()
            .WithParameterName("roundDuration");
    }
}
