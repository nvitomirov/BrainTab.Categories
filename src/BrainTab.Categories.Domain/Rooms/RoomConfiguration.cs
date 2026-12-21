namespace BrainTab.Categories.Domain.Rooms;

public sealed class RoomConfiguration
{
    public const int DefaultPlayerCapacity = 4;

    private const int MinimumPlayerCapacity = 2;
    private const int MaximumPlayerCapacity = 8;

    private static readonly TimeSpan DefaultRoundDuration = TimeSpan.FromSeconds(90);
    private static readonly TimeSpan MinimumRoundDuration = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan MaximumRoundDuration = TimeSpan.FromMinutes(5);

    public static TimeSpan DefaultReviewDurationPerCategory { get; } = TimeSpan.FromSeconds(15);

    public static IReadOnlyList<RoomColumn> DefaultColumns => GameLanguages.ColumnsFor(GameLanguages.Serbian);

    private readonly List<RoomColumn> _columns = [];

    private RoomConfiguration()
    {
        Columns = _columns.AsReadOnly();
    }

    private RoomConfiguration(int playerCapacity, IEnumerable<RoomColumn> columns, TimeSpan roundDuration, string gameLanguage)
        : this()
    {
        GameLanguage = gameLanguage;
        PlayerCapacity = playerCapacity;
        _columns.AddRange(columns);
        RoundDuration = roundDuration;
    }

    public int PlayerCapacity { get; private set; }
    public string GameLanguage { get; private set; } = GameLanguages.Serbian;
    public IReadOnlyList<RoomColumn> Columns { get; }
    public TimeSpan RoundDuration { get; private set; }
    public TimeSpan ReviewDurationPerCategory { get; } = DefaultReviewDurationPerCategory;

    public static RoomConfiguration Create(
        int playerCapacity = DefaultPlayerCapacity,
        IReadOnlyList<RoomColumn>? columns = null,
        TimeSpan? roundDuration = null,
        string? gameLanguage = null)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(playerCapacity, MinimumPlayerCapacity);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(playerCapacity, MaximumPlayerCapacity);

        var duration = roundDuration ?? DefaultRoundDuration;
        ArgumentOutOfRangeException.ThrowIfLessThan(duration, MinimumRoundDuration, nameof(roundDuration));
        ArgumentOutOfRangeException.ThrowIfGreaterThan(duration, MaximumRoundDuration, nameof(roundDuration));

        var language = gameLanguage ?? GameLanguages.Serbian;
        var defaults = GameLanguages.ColumnsFor(language);
        columns ??= defaults;
        var keys = new HashSet<string>(StringComparer.Ordinal);
        if (columns.Count == 0 || columns.Any(column => column is null ||
            string.IsNullOrWhiteSpace(column.Key) || string.IsNullOrWhiteSpace(column.Label) ||
            column.Key.Contains('\0') || column.Label.Contains('\0') || !keys.Add(column.Key)))
        {
            throw new ArgumentException("Select at least one column with a unique key and a non-empty label.", nameof(columns));
        }

        // Legacy clients could use built-in keys with their own labels.
        var selected = gameLanguage is null ? columns :
            columns.Select(column => defaults.FirstOrDefault(c => c.Key == column.Key) ?? column);
        return new RoomConfiguration(playerCapacity, selected, duration, language);
    }

    internal RoomConfiguration Copy()
        => new(PlayerCapacity, Columns.Select(column => column with { }), RoundDuration, GameLanguage);
}
