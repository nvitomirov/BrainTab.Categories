using BrainTab.Categories.Domain.Rooms;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Domain.UnitTests.Rooms;

public class RoomConfigurationTests
{
    [TestCase("", "city")]
    [TestCase(" ", "city")]
    [TestCase("en", " ")]
    public void Catalog_RejectsBlankLocaleOrCategoryId(string locale, string id)
    {
        var language = new GameLanguage(locale, ["A"], [new RoomColumn(id, "City")]);
        language.IsComplete.Should().BeFalse();
    }

    [Test]
    public void Catalog_FreezesTheSelectionAndTheAlphabet()
    {
        string[] alphabet = ["A", "Lj"];
        var language = new GameLanguage("sr-Latn-RS", alphabet, [new RoomColumn("city", "Grad")]);
        RoomColumn[] columns = [new("custom-1", "Reka")];
        var selection = new RoomSelection(columns: columns, gameLanguage: language.Locale);
        columns[0] = new RoomColumn("city", "Grad");
        var configuration = RoomConfiguration.Create(language, selection);
        alphabet[0] = "B";
        configuration.Columns.Should().Equal(new RoomColumn("custom-1", "Reka"));
        configuration.Alphabet.Should().Equal("A", "Lj");
    }

    [TestCase("", "City")]
    [TestCase("city", " ")]
    [TestCase("country", "Other")]
    public void Create_RejectsBlankOrDuplicateColumns(string key, string label)
    {
        Action create = () => TestGame.Configuration(columns: [new("country", "Country"), new(key, label)]);

        create.Should().Throw<ArgumentException>().WithParameterName("columns");
    }

    [Test]
    public void Create_RequiresAtLeastOneColumn()
    {
        Action create = () => TestGame.Configuration(columns: []);

        create.Should().Throw<ArgumentException>().WithParameterName("columns");
    }

    [Test]
    public void Create_SetsFifteenSecondsForReviewingEachCategory()
    {
        var configuration = TestGame.Configuration();

        configuration.ReviewDurationPerCategory.Should().Be(TimeSpan.FromSeconds(15));
    }

    [Test]
    public void Create_DefaultsRoundDurationToNinetySeconds()
    {
        var configuration = TestGame.Configuration();

        configuration.RoundDuration.Should().Be(TimeSpan.FromSeconds(90));
    }

    [TestCase(30)]
    [TestCase(60)]
    [TestCase(300)]
    public void Create_UsesTheSelectedRoundDuration(int seconds)
    {
        var roundDuration = TimeSpan.FromSeconds(seconds);

        var configuration = TestGame.Configuration(roundDuration: roundDuration);

        configuration.RoundDuration.Should().Be(roundDuration);
    }

    [TestCase(29)]
    [TestCase(301)]
    public void Create_RejectsRoundDurationOutsideTheAllowedRange(int seconds)
    {
        var roundDuration = TimeSpan.FromSeconds(seconds);

        Action create = () => TestGame.Configuration(roundDuration: roundDuration);

        create.Should().Throw<ArgumentOutOfRangeException>()
            .WithParameterName("roundDuration");
    }
    [Test]
    public void Create_AcceptsTheMaximumColumnCountAndLengths()
    {
        var columns = Enumerable.Range(0, 12)
            .Select(index => new RoomColumn(index == 0 ? new string('k', 64) : $"column-{index}",
                index == 0 ? new string('ž', 28) : $"Column {index}"))
            .ToArray();

        var configuration = TestGame.Configuration(columns: columns);

        configuration.Columns.Should().HaveCount(12);
    }

    [Test]
    public void Create_RejectsMoreThanTwelveColumns()
    {
        var columns = Enumerable.Range(0, 13).Select(index => new RoomColumn($"column-{index}", $"Column {index}")).ToArray();

        Action create = () => TestGame.Configuration(columns: columns);

        create.Should().Throw<ArgumentException>().WithParameterName("columns");
    }

    [TestCase(65, 1)]
    [TestCase(1, 29)]
    public void Create_RejectsOversizedColumnText(int keyLength, int labelLength)
    {
        Action create = () => TestGame.Configuration(columns:
            [new RoomColumn(new string('k', keyLength), new string('ž', labelLength))]);

        create.Should().Throw<ArgumentException>().WithParameterName("columns");
    }

}
