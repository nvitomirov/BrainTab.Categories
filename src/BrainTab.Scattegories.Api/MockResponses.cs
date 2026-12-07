namespace BrainTab.Scattegories.Api;

public static class MockResponses
{
    public const string RoundId = "round-001";

    private const int DefaultDuration = 90;
    private const int ReviewDuration = 15;
    private static readonly Lazy<DateTimeOffset> RoundStartedAt = new(() => DateTimeOffset.UtcNow);

    private static readonly ColumnRequest[] DefaultColumns =
    [
        new("city", "Grad"),
        new("country", "Država"),
        new("mountain", "Planina"),
        new("animal", "Životinja"),
        new("plant", "Biljka"),
        new("object", "Predmet"),
        new("name", "Ime")
    ];

    private static readonly MemberSnapshot[] Members =
    [
        new("player-ana", "Ana", "fox", true, true),
        new("player-marko", "Marko", "bear", false, true),
        new("player-iva", "Iva", "owl", false, true)
    ];

    public static string Player(HttpContext context) =>
        context.Request.Headers["X-Mock-Player"].ToString().ToLowerInvariant() switch
        {
            "marko" => "marko",
            "iva" => "iva",
            _ => "host"
        };

    public static string PlayerId(string player) => player switch
    {
        "marko" => "player-marko",
        "iva" => "player-iva",
        _ => "player-ana"
    };

    public static object Profile(HttpContext context) => Profile(Player(context));

    private static object Profile(string player) => player switch
    {
        "marko" => Profile("Marko", "bear", "player-marko"),
        "iva" => Profile("Iva", "owl", "player-iva"),
        _ => Profile("Ana", "fox", "player-ana")
    };

    public static object Profile(string nickname, string? avatar) =>
        Profile(nickname, avatar, "player-ana");

    private static object Profile(string nickname, string? avatar, string playerId) =>
        new { playerId, nickname, avatar, mock = true };

    public static IResult Snapshot(string code, string? phase, string player) =>
        phase?.ToLowerInvariant() switch
        {
            null or "lobby" => Microsoft.AspNetCore.Http.Results.Ok(Room(code, "lobby", player)),
            "entry" => Microsoft.AspNetCore.Http.Results.Ok(Room(code, "entry", player)),
            "review" => Microsoft.AspNetCore.Http.Results.Ok(Room(code, "review", player)),
            "results" => Microsoft.AspNetCore.Http.Results.Ok(Room(code, "results", player)),
            _ => Microsoft.AspNetCore.Http.Results.ValidationProblem(
                new Dictionary<string, string[]> { ["phase"] = ["Use lobby, entry, review, or results."] })
        };

    public static RoomSnapshot Room(string code, string phase, string player, RoomConfigurationRequest? requested = null)
    {
        var columns = requested?.Columns is { Length: > 0 } ? requested.Columns : DefaultColumns;
        var capacity = requested?.PlayerCapacity is >= 2 and <= 8 ? requested.PlayerCapacity : 4;
        var duration = requested?.RoundDurationSeconds is >= 30 and <= 300
            ? requested.RoundDurationSeconds : DefaultDuration;
        var roomCode = code.ToUpperInvariant();
        var version = phase switch { "entry" => 2, "review" => 3, "results" => 4, _ => 1 };
        RoundSnapshot? round = null;
        if (phase != "lobby")
        {
            var startedAt = RoundStartedAt.Value;
            var endsAt = startedAt.AddSeconds(duration);
            var review = phase == "review" ? Review(code, RoundId, player, endsAt.AddSeconds(ReviewDuration)) : null;
            round = new RoundSnapshot(RoundId, 1, "A", startedAt, endsAt, review?.Column.Id, review?.EndsAt,
                phase == "entry" ? [new SavedAnswer("city", player == "iva" ? "Amsterdam" : "Atina", true)] : null,
                review, phase == "results" ? Results(code, RoundId) : null);
        }

        return new RoomSnapshot("room-001", roomCode, $"/join/{roomCode}", version, phase,
            PlayerId(player), "player-ana", new RoomSettings(capacity, duration, ReviewDuration, columns),
            Members.Take(capacity).ToArray(), round);
    }

    public static ReviewSnapshot Review(string code, string roundId, string player) =>
        Review(code, roundId, player, RoundStartedAt.Value.AddSeconds(DefaultDuration + ReviewDuration));

    private static ReviewSnapshot Review(string code, string roundId, string player, DateTimeOffset endsAt) =>
        new(code.ToUpperInvariant(), roundId, 3, "review", new("city", "Grad"), endsAt,
        [
            new("answer-ana-city", "player-ana", "Ana", "Atina", player != "host"),
            new("answer-marko-city", "player-marko", "Marko", "Atina", player != "marko"),
            new("answer-iva-city", "player-iva", "Iva", "Amsterdam", player != "iva")
        ]);

    public static RoundResults Results(string code, string roundId) =>
        new(code.ToUpperInvariant(), roundId, 4, "results", "A",
        [
            new("player-iva", "Iva", 30, 1,
            [
                new("city", "Amsterdam", 10, "unique", 0, 2),
                new("country", "Albanija", 10, "unique", 0, 2),
                new("animal", "Antilopa", 10, "unique", 0, 2),
                new("mountain", "", 0, "empty", 0, 2),
                new("plant", "", 0, "empty", 0, 2),
                new("object", "", 0, "empty", 0, 2),
                new("name", "", 0, "empty", 0, 2)
            ]),
            new("player-marko", "Marko", 25, 2,
            [
                new("city", "Atina", 5, "duplicate", 0, 2),
                new("country", "Austrija", 10, "unique", 0, 2),
                new("animal", "Aligator", 10, "unique", 0, 2),
                new("mountain", "", 0, "empty", 0, 2),
                new("plant", "", 0, "empty", 0, 2),
                new("object", "", 0, "empty", 0, 2),
                new("name", "", 0, "empty", 0, 2)
            ]),
            new("player-ana", "Ana", 5, 3,
            [
                new("city", "Atina", 5, "duplicate", 0, 2),
                new("country", "", 0, "empty", 0, 2, "Argentina"),
                new("animal", "Antilopa", 0, "rejected", 2, 2),
                new("mountain", "", 0, "empty", 0, 2),
                new("plant", "", 0, "empty", 0, 2),
                new("object", "", 0, "empty", 0, 2),
                new("name", "", 0, "empty", 0, 2)
            ]),
        ]);
}
