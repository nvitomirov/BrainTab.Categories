namespace BrainTab.Categories.Domain.Rooms;

// Validated host input, independent of the catalog version used when the command runs.
public sealed class RoomSelection
{
    public RoomSelection(int playerCapacity = RoomConfiguration.DefaultPlayerCapacity,
        IReadOnlyList<RoomColumn>? columns = null, TimeSpan? roundDuration = null, string? gameLanguage = null)
    {
        RoundDuration = roundDuration ?? RoomConfiguration.DefaultRoundDuration;
        RoomConfiguration.Validate(playerCapacity, columns, RoundDuration);
        PlayerCapacity = playerCapacity;
        Columns = columns is null ? null : Array.AsReadOnly(columns.ToArray());
        GameLanguage = gameLanguage;
    }

    public int PlayerCapacity { get; }
    public IReadOnlyList<RoomColumn>? Columns { get; }
    public TimeSpan RoundDuration { get; }
    public string? GameLanguage { get; }
    public string Locale => GameLanguage ?? Rooms.GameLanguage.DefaultLocale;
}
