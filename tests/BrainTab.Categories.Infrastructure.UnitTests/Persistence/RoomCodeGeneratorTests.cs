using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence;

public sealed class RoomCodeGeneratorTests
{
    [Test]
    public void EffectivePronounceableSpaceExceedsLegacySpaceEvenAfterFiltering()
    {
        string[] positions = Enumerable.Range(0, RoomCode.PronounceableLength)
            .Select(index => index % 2 == 0 ? RoomCode.Consonants : RoomCode.Vowels).ToArray();
        long raw = positions.Aggregate(1L, (total, chars) => total * chars.Length);
        long excludedUpperBound = 0;
        foreach (var fragment in RoomCodeGenerator.BlockedFragments)
        for (var start = 0; start <= positions.Length - fragment.Length; start++)
        {
            if (!fragment.Select((c, offset) => positions[start + offset].Contains(c)).All(valid => valid)) continue;
            var restricted = positions.Skip(start).Take(fragment.Length).Aggregate(1L, (total, chars) => total * chars.Length);
            excludedUpperBound += raw / restricted;
        }

        long legacySpace = Enumerable.Repeat(RoomCodeGenerator.LegacyAlphabet.Length, 6)
            .Aggregate(1L, (total, count) => total * count);
        (raw - excludedUpperBound).Should().BeGreaterThan(legacySpace);
    }

    [Test]
    public void GeneratedWordsHaveOnlyAllowedSyllablesAndNoBlockedFragment()
    {
        for (var i = 0; i < 200; i++)
        {
            var code = RoomCodeGenerator.Generate(true);
            code.Should().MatchRegex("^(?:[BCDFGJKLMNPRSTVZ][AEIOU]){5}$");
            RoomCode.TryNormalize(code, out var canonical).Should().BeTrue();
            canonical.Should().Be(code);
            RoomCodeGenerator.BlockedFragments.Should().NotContain(fragment => code.Contains(fragment));
        }
        RoomCodeGenerator.Generate(false).Should().MatchRegex("^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$");
    }
}
