using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence;

public sealed class ResultExampleCatalogTests
{
    [TestCase("Lj", "Ljubljana")]
    [TestCase("Nj", "Njujork")]
    [TestCase("Dž", "Džakarta")]
    public void Find_ReturnsVerifiedSerbianDigraphCities(string letter, string expected)
        => ResultExampleCatalog.Find("sr-Latn", "city", letter).Should().Be(expected);

    [TestCase("sr", "Aranđelovac")]
    [TestCase("sr-Latn-RS", "Aranđelovac")]
    [TestCase("en-US", "Amsterdam")]
    public void Find_NormalizesSupportedLanguageTags(string locale, string expected)
        => ResultExampleCatalog.Find(locale, "city", "A").Should().Be(expected);

    [Test]
    public void Find_DoesNotInventExamplesForCustomCategoriesOrUnknownLocales()
    {
        ResultExampleCatalog.Find("sr-Latn", "custom-river", "Dž").Should().BeNull();
        ResultExampleCatalog.Find("de-DE", "city", "D").Should().BeNull();
    }
}
