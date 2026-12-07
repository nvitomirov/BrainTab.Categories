using BrainTab.Scattegories.Domain.Rooms;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Scattegories.Domain.UnitTests.Rooms;

public class RoomConfigurationTests
{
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
