namespace BrainTab.Categories.Domain.Rooms;

// Canonical form for a room locator; membership and rate limits are separate.
public static class RoomCode
{
    public const string Consonants = "BCDFGJKLMNPRSTVZ";
    public const string Vowels = "AEIOU";
    public const int PronounceableLength = 10;

    public static bool TryNormalize(string? input, out string code)
    {
        code = input?.Trim() ?? "";
        if (code.Length is not (6 or PronounceableLength) || !code.All(char.IsAsciiLetterOrDigit))
            return false;

        code = code.ToUpperInvariant();
        if (code.Length == 6) return true; // Includes all historically accepted ASCII alphanumerics.
        for (var i = 0; i < code.Length; i++)
        {
            if (!(i % 2 == 0 ? Consonants : Vowels).Contains(code[i])) return false;
        }
        return true;
    }

}
