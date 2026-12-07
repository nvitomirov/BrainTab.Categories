namespace BrainTab.Scattegories.Api;

public static class MockResponses
{
    public const string RoundId = "round-001";

    private static readonly object[] DefaultColumns =
    [
        new { id = "city", name = "Grad" },
        new { id = "country", name = "Država" },
        new { id = "mountain", name = "Planina" },
        new { id = "animal", name = "Životinja" },
        new { id = "plant", name = "Biljka" },
        new { id = "object", name = "Predmet" },
        new { id = "name", name = "Ime" }
    ];

    private static readonly object[] Members =
    [
        new { playerId = "player-ana", nickname = "Ana", avatar = "fox", isHost = true, isActive = true },
        new { playerId = "player-marko", nickname = "Marko", avatar = "bear", isHost = false, isActive = true },
        new { playerId = "player-iva", nickname = "Iva", avatar = "owl", isHost = false, isActive = true }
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

    public static object Room(string code, string phase, string player, RoomConfigurationRequest? requested = null)
    {
        var isLobby = phase == "lobby";
        var columns = requested?.Columns is { Length: > 0 }
            ? requested.Columns.Select(column => (object)new { id = column.Id, name = column.Name }).ToArray()
            : DefaultColumns;
        var capacity = requested?.PlayerCapacity is >= 2 and <= 8 ? requested.PlayerCapacity : 4;
        var duration = requested?.RoundDurationSeconds is >= 30 and <= 300
            ? requested.RoundDurationSeconds : 90;
        var now = DateTimeOffset.UtcNow;

        return new
        {
            roomId = "room-001",
            roomCode = code.ToUpperInvariant(),
            invitationPath = $"/join/{code.ToUpperInvariant()}",
            stateVersion = phase switch { "entry" => 2, "review" => 3, "results" => 4, _ => 1 },
            phase,
            currentPlayerId = PlayerId(player),
            hostPlayerId = "player-ana",
            configuration = new
            {
                playerCapacity = capacity,
                roundDurationSeconds = duration,
                reviewDurationSeconds = 15,
                columns
            },
            members = Members,
            round = isLobby ? null : new
            {
                roundId = RoundId,
                number = 1,
                letter = "A",
                startedAt = now,
                endsAt = now.AddSeconds(duration),
                activeColumnId = phase == "review" ? "city" : null,
                reviewEndsAt = phase == "review" ? now.AddSeconds(15) : (DateTimeOffset?)null,
                myAnswers = phase == "entry" ? OwnAnswers(player) : null,
                review = phase == "review" ? Review(code, RoundId, player) : null,
                results = phase == "results" ? Results(code, RoundId) : null
            },
            mock = true
        };
    }

    private static object[] OwnAnswers(string player) => player switch
    {
        "marko" => [new { columnId = "city", answer = "Atina", saved = true }],
        "iva" => [new { columnId = "city", answer = "Amsterdam", saved = true }],
        _ => [new { columnId = "city", answer = "Atina", saved = true }]
    };

    public static object Review(string code, string roundId, string player) => new
    {
        roomCode = code.ToUpperInvariant(),
        roundId,
        stateVersion = 3,
        phase = "review",
        column = new { id = "city", name = "Grad" },
        endsAt = DateTimeOffset.UtcNow.AddSeconds(15),
        answers = new object[]
        {
            new { answerId = "answer-ana-city", authorId = "player-ana", authorNickname = "Ana", text = "Atina", canVote = player != "host" },
            new { answerId = "answer-marko-city", authorId = "player-marko", authorNickname = "Marko", text = "Atina", canVote = player != "marko" },
            new { answerId = "answer-iva-city", authorId = "player-iva", authorNickname = "Iva", text = "Amsterdam", canVote = player != "iva" }
        },
        mock = true
    };

    public static object Results(string code, string roundId) => new
    {
        roomCode = code.ToUpperInvariant(),
        roundId,
        stateVersion = 4,
        phase = "results",
        letter = "A",
        players = new object[]
        {
            new
            {
                playerId = "player-iva", nickname = "Iva", total = 30, rank = 1,
                cells = new object[]
                {
                    Cell("city", "Amsterdam", 10, "unique", 0, 2),
                    Cell("country", "Albanija", 10, "unique", 0, 2),
                    Cell("animal", "Antilopa", 10, "unique", 0, 2),
                    Cell("mountain", "", 0, "empty", 0, 2),
                    Cell("plant", "", 0, "empty", 0, 2),
                    Cell("object", "", 0, "empty", 0, 2),
                    Cell("name", "", 0, "empty", 0, 2)
                }
            },
            new
            {
                playerId = "player-marko", nickname = "Marko", total = 25, rank = 2,
                cells = new object[]
                {
                    Cell("city", "Atina", 5, "duplicate", 0, 2),
                    Cell("country", "Austrija", 10, "unique", 0, 2),
                    Cell("animal", "Aligator", 10, "unique", 0, 2),
                    Cell("mountain", "", 0, "empty", 0, 2),
                    Cell("plant", "", 0, "empty", 0, 2),
                    Cell("object", "", 0, "empty", 0, 2),
                    Cell("name", "", 0, "empty", 0, 2)
                }
            },
            new
            {
                playerId = "player-ana", nickname = "Ana", total = 5, rank = 3,
                cells = new object[]
                {
                    Cell("city", "Atina", 5, "duplicate", 0, 2),
                    Cell("country", "", 0, "empty", 0, 2, "Argentina"),
                    Cell("animal", "Antilopa", 0, "rejected", 2, 2),
                    Cell("mountain", "", 0, "empty", 0, 2),
                    Cell("plant", "", 0, "empty", 0, 2),
                    Cell("object", "", 0, "empty", 0, 2),
                    Cell("name", "", 0, "empty", 0, 2)
                }
            }
        },
        mock = true
    };

    private static object Cell(string columnId, string answer, int points, string reason,
        int rejectionVotes, int eligibleVoters, string? example = null) => new
    {
        columnId, answer, points, reason, rejectionVotes, eligibleVoters, example
    };
}
