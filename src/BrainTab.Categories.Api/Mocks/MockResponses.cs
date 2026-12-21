using BrainTab.Categories.Api.Contracts;

namespace BrainTab.Categories.Api.Mocks;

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

    public static IResult Snapshot(string code, string? phase, string player) =>
        Enum.TryParse<GamePhase>(phase ?? nameof(GamePhase.Lobby), true, out var parsed)
            && parsed is GamePhase.Lobby or GamePhase.Answering or GamePhase.Reviewing or GamePhase.Results
            && string.Equals(parsed.ToString(), phase ?? nameof(GamePhase.Lobby), StringComparison.OrdinalIgnoreCase)
            ? Microsoft.AspNetCore.Http.Results.Ok(Room(code, parsed, player))
            : Microsoft.AspNetCore.Http.Results.ValidationProblem(
                new Dictionary<string, string[]> { ["phase"] = ["Use lobby, answering, reviewing, or results."] });

    public static RoomSnapshot Room(string code, GamePhase phase, string player)
    {
        var roomCode = code.ToUpperInvariant();
        var version = phase switch { GamePhase.Answering => 2, GamePhase.Reviewing => 3, GamePhase.Results => 4, _ => 1 };
        RoundSnapshot? round = null;
        if (phase != GamePhase.Lobby)
        {
            var startedAt = RoundStartedAt.Value;
            var endsAt = startedAt.AddSeconds(DefaultDuration);
            var review = phase == GamePhase.Reviewing ? Review(code, RoundId, player, endsAt.AddSeconds(ReviewDuration)) : null;
            round = new RoundSnapshot(RoundId, 1, "A", startedAt, endsAt, review?.Column.Id, review?.EndsAt,
                phase == GamePhase.Answering ? [new SavedAnswer("city", player == "iva" ? "Amsterdam" : "Atina", true)] : null,
                review, phase == GamePhase.Results ? Results(code, RoundId) : null);
        }

        return new RoomSnapshot("room-001", roomCode, $"/join/{roomCode}", version, phase,
            PlayerId(player), "player-ana", new RoomSettings(4, DefaultDuration, ReviewDuration, DefaultColumns, "sr-Latn"),
            Members.ToArray(), round);
    }

    private static ReviewSnapshot Review(string code, string roundId, string player, DateTimeOffset endsAt) =>
        new(code.ToUpperInvariant(), roundId, 3, GamePhase.Reviewing, new("city", "Grad"), endsAt,
        [
            new("answer-ana-city", "player-ana", "Ana", "Atina", player != "host"),
            new("answer-marko-city", "player-marko", "Marko", "Atina", player != "marko"),
            new("answer-iva-city", "player-iva", "Iva", "Amsterdam", player != "iva")
        ]);

    public static RoundResults Results(string code, string roundId) =>
        new(code.ToUpperInvariant(), roundId, 4, GamePhase.Results, "A",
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
