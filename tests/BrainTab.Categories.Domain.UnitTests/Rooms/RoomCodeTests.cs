using System.Text.Json;
using BrainTab.Categories.Domain.Rooms;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Domain.UnitTests.Rooms;

public sealed class RoomCodeTests
{
    [TestCase("  abc123 ", "ABC123")]
    [TestCase(" zepakotiva ", "ZEPAKOTIVA")]
    [TestCase("000OOI", "000OOI")]
    public void NormalizesBothFormats(string input, string expected)
    {
        RoomCode.TryNormalize(input, out var code).Should().BeTrue();
        code.Should().Be(expected);
    }

    [TestCase("ZEPAKOTIV")]
    [TestCase("ZEPAKOTIV1")]
    [TestCase("ZEPAKOTIVA1")]
    [TestCase("ZEPA KO TIVA")]
    [TestCase("ZEPAKOTIŠA")]
    [TestCase("ABC１２３")]
    [TestCase("ZEPAKOTİVA")]
    public void RejectsMalformedOrNonAsciiCodes(string input)
        => RoomCode.TryNormalize(input, out _).Should().BeFalse();

    [Test]
    public void OldCreateCommandSerializationIsIdenticalWhenOptInIsOmittedOrFalse()
    {
        var selection = new RoomSelection();
        var legacy = new
        {
            selection.PlayerCapacity, selection.Columns, selection.RoundDuration, selection.GameLanguage, selection.Locale
        };
        JsonSerializer.Serialize(new { create = selection }).Should().Be(JsonSerializer.Serialize(new { create = legacy }));
        JsonSerializer.Serialize(new { create = new RoomSelection(pronounceableCode: false) })
            .Should().Be(JsonSerializer.Serialize(new { create = legacy }));
        JsonSerializer.Serialize(new { create = new RoomSelection(pronounceableCode: true) })
            .Should().Contain("\"PronounceableCode\":true");
    }
}
