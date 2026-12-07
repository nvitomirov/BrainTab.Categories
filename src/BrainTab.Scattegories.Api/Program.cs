using BrainTab.Scattegories.Api;
using Microsoft.OpenApi;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSignalR();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options => options.SwaggerDoc("v1", new OpenApiInfo
{
    Title = "Scattegories Mock API",
    Version = "v1",
    Description = "Mock endpoints for the multiplayer geography quiz. Responses are sample data and are not persisted."
}));

var app = builder.Build();
app.Use(async (context, next) =>
{
    context.Response.Headers.CacheControl = "private, no-store";
    context.Response.Headers["X-Mock-Api"] = "true";
    await next();
});
app.UseSwagger();
app.UseSwaggerUI();

var api = app.MapGroup("/api").WithTags("Mock game API");
api.MapGet("/health", () => Results.Ok(new { status = "ok", mock = true }))
    .WithSummary("Check API health")
    .WithDescription("Returns a successful health response and indicates that this service uses mock data.");

api.MapGet("/profile", (HttpContext context) => Results.Ok(MockResponses.Profile(context)))
    .WithSummary("Get the selected mock profile")
    .WithDescription("Returns Ana by default, or Marko or Iva when selected with the X-Mock-Player header. No session is checked.");
api.MapPost("/profile", (ProfileRequest request) =>
    string.IsNullOrWhiteSpace(request.Nickname)
        ? Results.ValidationProblem(new Dictionary<string, string[]> { ["nickname"] = ["A nickname is required."] })
        : Results.Ok(MockResponses.Profile(request.Nickname.Trim(), request.Avatar)))
    .WithSummary("Create a mock player profile")
    .WithDescription("Echoes the submitted nickname and optional avatar image key with a sample player ID. A blank nickname returns a validation error; no session cookie is created.");
api.MapPost("/session/renew", (HttpContext context) => Results.Ok(new
{
    participant = MockResponses.Profile(context),
    expiresAt = DateTimeOffset.UtcNow.AddDays(7),
    mock = true
}))
    .WithSummary("Get a mock session renewal")
    .WithDescription("Returns the selected mock profile and a sample expiry seven days from the request. No session or cookie is changed.");

api.MapPost("/rooms", (CreateRoomRequest? request) => Results.Ok(new
{
    commandId = request?.CommandId,
    snapshot = MockResponses.Room("GEOG42", "lobby", "host", request?.Configuration),
    mock = true
}))
    .WithSummary("Create a mock room")
    .WithDescription("Returns a lobby snapshot with room code GEOG42. Optional settings appear in this response, but the room is not stored.");
api.MapPost("/rooms/{code}/join", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        snapshot = MockResponses.Room(code, "lobby", MockResponses.Player(context)),
        mock = true
    }))
    .WithSummary("Join a mock room")
    .WithDescription("Returns a lobby snapshot for the selected mock player and echoes the room code and command ID. Membership is not stored or checked.");
api.MapGet("/rooms/{code}", (string code, string? phase, HttpContext context) =>
    MockResponses.Snapshot(code, phase, MockResponses.Player(context)))
    .WithSummary("Get a personalized mock room snapshot")
    .WithDescription("Returns lobby, entry, review, or results data selected by the optional phase query parameter. Entry data includes only the selected player's answers.");
api.MapGet("/rooms/{code}/resync", (string code, string? phase, HttpContext context) =>
    MockResponses.Snapshot(code, phase, MockResponses.Player(context)))
    .WithSummary("Reload a mock room snapshot")
    .WithDescription("Returns the same personalized snapshot as GET /api/rooms/{code}, intended to simulate recovery after a lost connection.");
api.MapPost("/rooms/{code}/start", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        snapshot = MockResponses.Room(code, "entry", MockResponses.Player(context)),
        mock = true
    }))
    .WithSummary("Start a mock round")
    .WithDescription("Returns an entry-phase snapshot with a sample letter and deadline. It does not change the stored room phase.");
api.MapPut("/rooms/{code}/rounds/{roundId}/answers/{columnId}",
    (string code, string roundId, string columnId, SaveAnswerRequest request, HttpContext context) =>
        Results.Ok(new
        {
            commandId = request.CommandId,
            roomCode = code.ToUpperInvariant(),
            roundId,
            columnId,
            playerId = MockResponses.PlayerId(MockResponses.Player(context)),
            answer = request.Answer,
            savedAt = DateTimeOffset.UtcNow,
            stateVersion = 2,
            mock = true
        }))
    .WithSummary("Save a mock answer")
    .WithDescription("Echoes the answer, column, player, round, and command ID with a sample save time. The answer is not persisted.");
api.MapGet("/rooms/{code}/rounds/{roundId}/reviews/current",
    (string code, string roundId, HttpContext context) =>
        Results.Ok(MockResponses.Review(code, roundId, MockResponses.Player(context))))
    .WithSummary("Get the active mock review")
    .WithDescription("Returns all three sample answers for the city column, a sample review deadline, and whether the selected player may vote on each answer.");
api.MapPost("/rooms/{code}/rounds/{roundId}/reviews/{answerId}/votes",
    (string code, string roundId, string answerId, VoteRequest request, HttpContext context) =>
        Results.Ok(new
        {
            commandId = request.CommandId,
            roomCode = code.ToUpperInvariant(),
            roundId,
            answerId,
            voterId = MockResponses.PlayerId(MockResponses.Player(context)),
            accepted = request.Accepted,
            stateVersion = 3,
            mock = true
        }))
    .WithSummary("Submit a mock review vote")
    .WithDescription("Echoes the selected answer, voter, accept or reject choice, and command ID. No vote is stored or counted.");
api.MapGet("/rooms/{code}/rounds/{roundId}/results",
    (string code, string roundId) => Results.Ok(MockResponses.Results(code, roundId)))
    .WithSummary("Get mock round results")
    .WithDescription("Returns fixed per-cell scores, scoring reasons, totals, and ranking, including examples of 0, 5, and 10 points.");
api.MapPost("/rooms/{code}/rounds/{roundId}/continue",
    (string code, string roundId, CommandRequest? request, HttpContext context) =>
        Results.Ok(new
        {
            commandId = request?.CommandId,
            roomCode = code.ToUpperInvariant(),
            roundId,
            playerId = MockResponses.PlayerId(MockResponses.Player(context)),
            ready = true,
            waitingFor = new[] { "player-iva" },
            stateVersion = 5,
            mock = true
        }))
    .WithSummary("Confirm mock continuation")
    .WithDescription("Acknowledges the selected player's readiness and returns a sample waiting-for list. It does not start another round.");
api.MapPost("/rooms/{code}/leave", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        roomCode = code.ToUpperInvariant(),
        playerId = MockResponses.PlayerId(MockResponses.Player(context)),
        left = true,
        mock = true
    }))
    .WithSummary("Leave a mock room")
    .WithDescription("Acknowledges a departure for the selected mock player. The sample room membership remains unchanged.");

app.MapHub<MockGameHub>("/hubs/game");
app.Run();

public partial class Program;
