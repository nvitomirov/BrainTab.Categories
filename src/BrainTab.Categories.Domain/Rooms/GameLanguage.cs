namespace BrainTab.Categories.Domain.Rooms;

public sealed record GameLanguage(string Locale, IReadOnlyList<string> Alphabet, IReadOnlyList<RoomColumn> Columns)
{
    public const string DefaultLocale = "sr-Latn";

    public bool IsComplete =>
        !string.IsNullOrWhiteSpace(Locale) && Locale == Locale.Trim() &&
        Alphabet.Count > 0 && Alphabet.All(letter => !string.IsNullOrWhiteSpace(letter) && letter == letter.Trim()) &&
        Alphabet.Distinct(StringComparer.Ordinal).Count() == Alphabet.Count &&
        Columns.Count > 0 && Columns.All(column =>
            !string.IsNullOrWhiteSpace(column.Key) && !string.IsNullOrWhiteSpace(column.Label));
}
