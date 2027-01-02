using System.Security.Cryptography;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

internal static class RoomCodeGenerator
{
    internal const string LegacyAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    internal static IReadOnlyList<string> BlockedFragments { get; } = Array.AsReadOnly(
        new[] { "JEB", "KUR", "PIZ", "KAKA", "GOV", "SISA", "MUDO", "PICA", "FUK", "SUK" });

    internal static string Generate(bool pronounceable)
    {
        if (!pronounceable) return RandomNumberGenerator.GetString(LegacyAlphabet, 6);

        // Five independent consonant-vowel syllables have 80^5 possible values before filtering.
        // Rejection sampling keeps the allowed values uniformly distributed.
        Span<char> chars = stackalloc char[RoomCode.PronounceableLength];
        for (var attempt = 0; attempt < 128; attempt++)
        {
            for (var index = 0; index < chars.Length; index++)
            {
                var alphabet = index % 2 == 0 ? RoomCode.Consonants : RoomCode.Vowels;
                chars[index] = alphabet[RandomNumberGenerator.GetInt32(alphabet.Length)];
            }

            var candidate = new string(chars);
            if (!BlockedFragments.Any(fragment => candidate.Contains(fragment, StringComparison.Ordinal)))
                return candidate;
        }

        throw new InvalidOperationException("Could not generate a suitable room code.");
    }
}
