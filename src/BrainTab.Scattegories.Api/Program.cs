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
api.MapGet("/health", () => Results.Ok(new { status = "ok", mock = true }));

api.MapGet("/profile", (HttpContext context) => Results.Ok(MockResponses.Profile(context)));
api.MapPost("/profile", (ProfileRequest request) =>
    string.IsNullOrWhiteSpace(request.Nickname)
        ? Results.ValidationProblem(new Dictionary<string, string[]> { ["nickname"] = ["A nickname is required."] })
        : Results.Ok(MockResponses.Profile(request.Nickname.Trim(), request.Avatar)));
api.MapPost("/session/renew", (HttpContext context) => Results.Ok(new
{
    participant = MockResponses.Profile(context),
    expiresAt = DateTimeOffset.UtcNow.AddDays(7),
    mock = true
}));

api.MapPost("/rooms", (CreateRoomRequest? request) => Results.Ok(new
{
    commandId = request?.CommandId,
    snapshot = MockResponses.Room("GEOG42", "lobby", "host", request?.Configuration),
    mock = true
}));
api.MapPost("/rooms/{code}/join", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        snapshot = MockResponses.Room(code, "lobby", MockResponses.Player(context)),
        mock = true
    }));
api.MapGet("/rooms/{code}", (string code, string? phase, HttpContext context) =>
    MockResponses.Snapshot(code, phase, MockResponses.Player(context)));
api.MapGet("/rooms/{code}/resync", (string code, string? phase, HttpContext context) =>
    MockResponses.Snapshot(code, phase, MockResponses.Player(context)));
api.MapPost("/rooms/{code}/start", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        snapshot = MockResponses.Room(code, "entry", MockResponses.Player(context)),
        mock = true
    }));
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
        }));
api.MapGet("/rooms/{code}/rounds/{roundId}/reviews/current",
    (string code, string roundId, HttpContext context) =>
        Results.Ok(MockResponses.Review(code, roundId, MockResponses.Player(context))));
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
        }));
api.MapGet("/rooms/{code}/rounds/{roundId}/results",
    (string code, string roundId) => Results.Ok(MockResponses.Results(code, roundId)));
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
        }));
api.MapPost("/rooms/{code}/leave", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        roomCode = code.ToUpperInvariant(),
        playerId = MockResponses.PlayerId(MockResponses.Player(context)),
        left = true,
        mock = true
    }));

app.MapHub<MockGameHub>("/hubs/game");
app.Run();

public partial class Program;
