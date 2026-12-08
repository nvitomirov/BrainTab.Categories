namespace BrainTab.Scattegories.Domain.Rooms;

public sealed class RoomConfiguration
{
    internal const int DefaultPlayerCapacity = 4;

    private const int MinimumPlayerCapacity = 2;
    private const int MaximumPlayerCapacity = 8;

    private static readonly TimeSpan DefaultRoundDuration = TimeSpan.FromSeconds(90);
    private static readonly TimeSpan MinimumRoundDuration = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan MaximumRoundDuration = TimeSpan.FromMinutes(5);

    public static TimeSpan DefaultReviewDurationPerCategory { get; } = TimeSpan.FromSeconds(20);

    public static IReadOnlyList<RoomColumn> DefaultColumns { get; } = Array.AsReadOnly<RoomColumn>(
    [
        new("city", "Grad"),
        new("country", "Država"),
        new("mountain", "Planina"),
        new("animal", "Životinja"),
        new("plant", "Biljka"),
        new("object", "Predmet"),
        new("name", "Ime")
    ]);

    private readonly List<RoomColumn> _columns = [];

    private RoomConfiguration()
    {
        Columns = _columns.AsReadOnly();
    }

    private RoomConfiguration(int playerCapacity, IEnumerable<RoomColumn> columns, TimeSpan roundDuration)
        : this()
    {
        PlayerCapacity = playerCapacity;
        _columns.AddRange(columns);
        RoundDuration = roundDuration;
    }

    public int PlayerCapacity { get; private set; }
    public IReadOnlyList<RoomColumn> Columns { get; }
    public TimeSpan RoundDuration { get; private set; }
    public TimeSpan ReviewDurationPerCategory { get; } = DefaultReviewDurationPerCategory;

    public static RoomConfiguration Create(
        int playerCapacity = DefaultPlayerCapacity,
        IReadOnlyList<RoomColumn>? columns = null,
        TimeSpan? roundDuration = null)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(playerCapacity, MinimumPlayerCapacity);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(playerCapacity, MaximumPlayerCapacity);

        var duration = roundDuration ?? DefaultRoundDuration;
        ArgumentOutOfRangeException.ThrowIfLessThan(duration, MinimumRoundDuration, nameof(roundDuration));
        ArgumentOutOfRangeException.ThrowIfGreaterThan(duration, MaximumRoundDuration, nameof(roundDuration));

        return new RoomConfiguration(playerCapacity, columns ?? DefaultColumns, duration);
    }

    internal RoomConfiguration Copy()
        => new(PlayerCapacity, Columns.Select(column => column with { }), RoundDuration);
}
