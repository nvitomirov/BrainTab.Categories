using BrainTab.Scattegories.Api;
using BrainTab.Scattegories.Infrastructure.Persistence;
using BrainTab.Scattegories.Infrastructure.Persistence.Rounds;
using Microsoft.EntityFrameworkCore;
using Microsoft.OpenApi;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
var postgres = builder.Configuration["BRAINTAB_POSTGRESQL"];
var postgresPassword = builder.Configuration["BRAINTAB_POSTGRES_PASSWORD"];
if (!string.IsNullOrWhiteSpace(postgres) && !string.IsNullOrEmpty(postgresPassword))
{
    postgres = new NpgsqlConnectionStringBuilder(postgres) { Password = postgresPassword }.ConnectionString;
}

if (args is ["migrate"])
{
    if (string.IsNullOrWhiteSpace(postgres))
    {
        throw new InvalidOperationException("Set BRAINTAB_POSTGRESQL before running database migrations.");
    }

    var options = new DbContextOptionsBuilder<ScattegoriesDbContext>().UseNpgsql(postgres).Options;
    await using var database = new ScattegoriesDbContext(options);
    await database.Database.MigrateAsync();
    return;
}

if (!string.IsNullOrWhiteSpace(postgres))
{
    builder.Services.AddDbContext<ScattegoriesDbContext>(options => options.UseNpgsql(postgres));
    builder.Services.AddRoundExpiration();
}

builder.Services.AddSignalR();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options => options.SwaggerDoc("v1", new OpenApiInfo
{
    Title = "Scattegories API",
    Version = "v1",
    Description = "HTTP API for the multiplayer geography quiz."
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

var api = app.MapGroup("/api").WithTags("Game API");
api.MapGet("/health", () => Results.Ok(new { status = "ok", mock = true }))
    .WithSummary("Check API health")
    .WithDescription("Returns the service health status.");

api.MapGet("/profile", (HttpContext context) => Results.Ok(MockResponses.Profile(context)))
    .WithSummary("Get the participant profile")
    .WithDescription("Returns the current participant's nickname and optional avatar image key.");
api.MapPost("/profile", (ProfileRequest request) =>
    string.IsNullOrWhiteSpace(request.Nickname)
        ? Results.ValidationProblem(new Dictionary<string, string[]> { ["nickname"] = ["A nickname is required."] })
        : Results.Ok(MockResponses.Profile(request.Nickname.Trim(), request.Avatar)))
    .WithSummary("Create a participant profile")
    .WithDescription("Creates a participant profile from a nickname and optional avatar image key and returns the profile.");
api.MapPost("/session/renew", (HttpContext context) => Results.Ok(new
{
    participant = MockResponses.Profile(context),
    expiresAt = DateTimeOffset.UtcNow.AddDays(7),
    mock = true
}))
    .WithSummary("Renew the participant session")
    .WithDescription("Renews the participant session and returns the participant profile and expiration time.");

api.MapPost("/rooms", (CreateRoomRequest? request) => Results.Ok(new
{
    commandId = request?.CommandId,
    snapshot = MockResponses.Room("GEOG42", "lobby", "host", request?.Configuration),
    mock = true
}))
    .WithSummary("Create a room")
    .WithDescription("Creates a room with the requested settings and returns its lobby snapshot and invitation code.");
api.MapPost("/rooms/{code}/join", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        snapshot = MockResponses.Room(code, "lobby", MockResponses.Player(context)),
        mock = true
    }))
    .WithSummary("Join a room")
    .WithDescription("Adds the participant to the room identified by its code and returns a personalized lobby snapshot.");
api.MapGet("/rooms/{code}", (string code, string? phase, HttpContext context) =>
    MockResponses.Snapshot(code, phase, MockResponses.Player(context)))
    .Produces<RoomSnapshot>()
    .ProducesValidationProblem()
    .WithSummary("Get a personalized room snapshot")
    .WithDescription("Returns the room's current phase, members, state version, and phase-specific data for the participant.");
api.MapGet("/rooms/{code}/resync", (string code, string? phase, HttpContext context) =>
    MockResponses.Snapshot(code, phase, MockResponses.Player(context)))
    .Produces<RoomSnapshot>()
    .ProducesValidationProblem()
    .WithSummary("Reload a room snapshot")
    .WithDescription("Returns the latest personalized room snapshot after a connection interruption.");
api.MapPost("/rooms/{code}/start", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        snapshot = MockResponses.Room(code, "entry", MockResponses.Player(context)),
        mock = true
    }))
    .WithSummary("Start a round")
    .WithDescription("Starts a round and returns the entry-phase room snapshot, letter, and answer deadline.");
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
    .WithSummary("Save an answer")
    .WithDescription("Creates or updates the participant's answer for a round and column and returns a save acknowledgement.");
api.MapGet("/rooms/{code}/rounds/{roundId}/reviews/current",
    (string code, string roundId, HttpContext context) =>
        Results.Ok(MockResponses.Review(code, roundId, MockResponses.Player(context))))
    .WithSummary("Get the active review")
    .WithDescription("Returns the active category's answers, review deadline, and voting eligibility for each answer.");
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
    .WithSummary("Submit a review vote")
    .WithDescription("Records an accept or reject vote for an answer and returns a vote acknowledgement.");
api.MapGet("/rooms/{code}/rounds/{roundId}/results",
    (string code, string roundId) => Results.Ok(MockResponses.Results(code, roundId)))
    .WithSummary("Get round results")
    .WithDescription("Returns answer scores and reasons, participant totals, and the round ranking.");
api.MapPost("/rooms/{code}/rounds/{roundId}/continue",
    (string code, string roundId, CommandRequest? request, HttpContext context) =>
    {
        var playerId = MockResponses.PlayerId(MockResponses.Player(context));
        return Results.Ok(new
        {
            commandId = request?.CommandId,
            roomCode = code.ToUpperInvariant(),
            roundId,
            playerId,
            ready = true,
            waitingFor = playerId == "player-iva" ? Array.Empty<string>() : ["player-iva"],
            stateVersion = 5,
            mock = true
        });
    })
    .WithSummary("Confirm continuation")
    .WithDescription("Records the participant's readiness for the next round and returns the continuation status.");
api.MapPost("/rooms/{code}/leave", (string code, CommandRequest? request, HttpContext context) =>
    Results.Ok(new
    {
        commandId = request?.CommandId,
        roomCode = code.ToUpperInvariant(),
        playerId = MockResponses.PlayerId(MockResponses.Player(context)),
        left = true,
        mock = true
    }))
    .WithSummary("Leave a room")
    .WithDescription("Ends the participant's room membership and returns a departure acknowledgement.");

app.MapHub<GameHub>("/hubs/game");
app.Run();

public partial class Program;
