using System.Text.Json.Serialization;

namespace BrainTab.Categories.Domain.Rooms;

// Validated host input, independent of the catalog version used when the command runs.
public sealed class RoomSelection
{
    public RoomSelection(int playerCapacity = RoomConfiguration.DefaultPlayerCapacity,
        IReadOnlyList<RoomColumn>? columns = null, TimeSpan? roundDuration = null, string? gameLanguage = null,
        IReadOnlyList<string>? excludedLetters = null, bool previewLetters = false)
    {
        RoundDuration = roundDuration ?? RoomConfiguration.DefaultRoundDuration;
        RoomConfiguration.Validate(playerCapacity, columns, RoundDuration);
        PlayerCapacity = playerCapacity;
        Columns = columns is null ? null : Array.AsReadOnly(columns.ToArray());
        GameLanguage = gameLanguage;
        if (excludedLetters is not null && (excludedLetters.Any(string.IsNullOrWhiteSpace) ||
            excludedLetters.Distinct(StringComparer.Ordinal).Count() != excludedLetters.Count))
            throw new ArgumentException("Excluded letters must be distinct alphabet entries.", nameof(excludedLetters));
        ExcludedLetters = excludedLetters is null ? null : Array.AsReadOnly(excludedLetters.ToArray());
        PreviewLetters = previewLetters;
    }

    public int PlayerCapacity { get; }
    public IReadOnlyList<RoomColumn>? Columns { get; }
    public TimeSpan RoundDuration { get; }
    public string? GameLanguage { get; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? ExcludedLetters { get; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool PreviewLetters { get; }
    public string Locale => GameLanguage ?? Rooms.GameLanguage.DefaultLocale;
}
