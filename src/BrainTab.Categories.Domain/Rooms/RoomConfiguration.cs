using System.Text;

namespace BrainTab.Categories.Domain.Rooms;

public sealed class RoomConfiguration
{
    public const int DefaultPlayerCapacity = 4;
    public const int MaximumColumnCount = 12;
    public const int MaximumColumnKeyLength = 64;
    public const int MaximumColumnLabelLength = 28;

    private const int MinimumPlayerCapacity = 2;
    private const int MaximumPlayerCapacity = 8;

    public static readonly TimeSpan DefaultRoundDuration = TimeSpan.FromSeconds(90);
    private static readonly TimeSpan MinimumRoundDuration = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan MaximumRoundDuration = TimeSpan.FromMinutes(5);

    public static TimeSpan DefaultReviewDurationPerCategory { get; } = TimeSpan.FromSeconds(15);

    private string[] _alphabet = [];
    private readonly List<RoomColumn> _columns = [];

    private RoomConfiguration()
    {
        Columns = _columns.AsReadOnly();
    }

    private RoomConfiguration(int playerCapacity, IEnumerable<RoomColumn> columns, TimeSpan roundDuration,
        string gameLanguage, IReadOnlyList<string> alphabet, bool previewLetters)
        : this()
    {
        GameLanguage = gameLanguage;
        PreviewLetters = previewLetters;
        _alphabet = alphabet.ToArray();
        PlayerCapacity = playerCapacity;
        _columns.AddRange(columns);
        RoundDuration = roundDuration;
    }

    public bool PreviewLetters { get; private set; }
    public int PlayerCapacity { get; private set; }
    public string GameLanguage { get; private set; } = null!;
    public IReadOnlyList<string> Alphabet => Array.AsReadOnly(_alphabet);
    public IReadOnlyList<RoomColumn> Columns { get; }
    public TimeSpan RoundDuration { get; private set; }
    public TimeSpan ReviewDurationPerCategory { get; } = DefaultReviewDurationPerCategory;

    public static RoomConfiguration Create(GameLanguage language, RoomSelection selection)
    {
        if (selection.Locale != language.Locale || !language.IsComplete)
            throw new ArgumentException("Choose a supported game language.", nameof(language));

        var columns = selection.Columns ?? language.Columns;
        // Clients omitting the language could use built-in IDs with their own labels.
        var selected = selection.GameLanguage is null ? columns :
            columns.Select(column => language.Columns.FirstOrDefault(c => c.Key == column.Key) ?? column);
        var exclusions = selection.ExcludedLetters ?? [];
        if (exclusions.Any(letter => !language.Alphabet.Contains(letter, StringComparer.Ordinal)))
            throw new ArgumentException("Choose excluded letters from the current alphabet.", nameof(selection));
        var alphabet = language.Alphabet.Except(exclusions, StringComparer.Ordinal).ToArray();
        if (alphabet.Length == 0)
            throw new ArgumentException("At least one letter must remain.", nameof(selection));
        return new RoomConfiguration(selection.PlayerCapacity, selected, selection.RoundDuration,
            language.Locale, alphabet, selection.PreviewLetters);
    }

    internal RoomConfiguration Copy()
        => new(PlayerCapacity, Columns.Select(column => column with { }), RoundDuration, GameLanguage, Alphabet, PreviewLetters);

    internal static void Validate(int playerCapacity, IReadOnlyList<RoomColumn>? columns, TimeSpan roundDuration)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(playerCapacity, MinimumPlayerCapacity);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(playerCapacity, MaximumPlayerCapacity);

        ArgumentOutOfRangeException.ThrowIfLessThan(roundDuration, MinimumRoundDuration);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(roundDuration, MaximumRoundDuration);
        if (columns is null) return;
        var keys = new HashSet<string>(StringComparer.Ordinal);
        if (columns.Count is 0 or > MaximumColumnCount || columns.Any(column => column is null ||
            string.IsNullOrWhiteSpace(column.Key) || string.IsNullOrWhiteSpace(column.Label) ||
            column.Key.Contains('\0') || column.Label.Contains('\0') ||
            column.Key.EnumerateRunes().Count() > MaximumColumnKeyLength ||
            column.Label.EnumerateRunes().Count() > MaximumColumnLabelLength || !keys.Add(column.Key)))
        {
            throw new ArgumentException("Select at least one column with a unique key and a non-empty label.", nameof(columns));
        }
    }
}
