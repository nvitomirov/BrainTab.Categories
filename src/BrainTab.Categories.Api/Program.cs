using BrainTab.Categories.Api;
using BrainTab.Categories.Api.Observability.Logging;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Participants;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using BrainTab.Categories.Infrastructure.Persistence.Participants;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.OpenApi;
using Npgsql;

var migrating = args is ["migrate"];
using var bootstrap = HostLogging.CreateConsole();
try
{
    var builder = WebApplication.CreateBuilder(args);
    var postgres = GetConnectionString(builder.Configuration);
    if (migrating)
    {
        await MigrateAsync(postgres);
        bootstrap.Information("Lifecycle {eventName}", "MigrationCompleted");
        return 0;
    }

    using var logger = HostLogging.Configure(builder);
    var app = BuildApi(builder, postgres);
    app.Lifetime.ApplicationStarted.Register(() => logger.Information("Lifecycle {eventName}", "HostStarted"));
    app.Lifetime.ApplicationStopped.Register(() => logger.Information("Lifecycle {eventName}", "HostStopped"));
    await app.RunAsync();
    return 0;
}
catch (Exception error) when (error is not HostAbortedException)
{
    bootstrap.Fatal(error, "Lifecycle {eventName}", migrating ? "MigrationFailed" : "StartupFailed");
    return 1;
}

static string? GetConnectionString(IConfiguration configuration)
{
    var postgres = configuration["BRAINTAB_POSTGRESQL"];
    var password = configuration["BRAINTAB_POSTGRES_PASSWORD"];
    return !string.IsNullOrWhiteSpace(postgres) && !string.IsNullOrEmpty(password)
        ? new NpgsqlConnectionStringBuilder(postgres) { Password = password }.ConnectionString
        : postgres;
}

static async Task MigrateAsync(string? postgres)
{
    if (string.IsNullOrWhiteSpace(postgres))
    {
        throw new InvalidOperationException("Set BRAINTAB_POSTGRESQL before running database migrations.");
    }

    var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(postgres).Options;
    await using var database = new CategoriesDbContext(options);
    await database.Database.MigrateAsync();
}

static WebApplication BuildApi(WebApplicationBuilder builder, string? postgres)
{
    if (!string.IsNullOrWhiteSpace(postgres))
    {
        builder.Services.AddDbContext<CategoriesDbContext>(options => options.UseNpgsql(postgres));
        builder.Services.AddRoundExpiration();
        builder.Services.AddRoundReviews();
        builder.Services.AddOutboxProcessing<PlayerJoinedOutboxHandler>();
        builder.Services.AddScoped<IRoomStore, RoomStore>();
        builder.Services.AddScoped<CreateRoomHandler>();
        builder.Services.AddScoped<JoinRoomHandler>();
        builder.Services.AddScoped<GetRoomHandler>();
        builder.Services.AddScoped<IParticipantSessionStore, ParticipantSessionStore>();
        builder.Services.AddScoped<ParticipantSessionService>();
    }

    builder.Services.AddAuthentication(AnonymousSessionAuthenticationHandler.SchemeName)
        .AddScheme<AuthenticationSchemeOptions, AnonymousSessionAuthenticationHandler>(
            AnonymousSessionAuthenticationHandler.SchemeName, _ => { });
    builder.Services.AddHttpContextAccessor();
    builder.Services.AddAuthorization();
    builder.Services.AddScoped<ICurrentParticipant, HttpCurrentParticipant>();
    builder.Services.AddSignalR();
    builder.Services.AddEndpointsApiExplorer();
    builder.Services.AddSwaggerGen(options => options.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "Categories API",
        Version = "v1",
        Description = "HTTP API for the multiplayer geography quiz."
    }));

    var app = builder.Build();
    app.Use(async (context, next) =>
    {
        context.Response.Headers.CacheControl = "private, no-store";
        await next();
    });
    app.UseSwagger();
    app.UseSwaggerUI();

    var api = app.MapGroup("/api").WithTags("Game API");
    api.MapGet("/health", () => Results.Ok(new { status = "ok", mock = true }))
        .WithSummary("Check API health")
        .WithDescription("Returns the service health status.");

    api.MapGet("/profile", ParticipantEndpoints.GetAsync)
        .WithSummary("Get the participant profile")
        .WithDescription("Returns the current participant's nickname and optional avatar image key.");
    api.MapPost("/profile", ParticipantEndpoints.CreateAsync)
        .WithSummary("Create a participant profile")
        .WithDescription("Creates a participant profile from a nickname and optional avatar image key and returns the profile.");
    api.MapPost("/session/renew", ParticipantEndpoints.RenewAsync)
        .WithSummary("Renew the participant session")
        .WithDescription("Renews the participant session and returns the participant profile and expiration time.");

    var rooms = api.MapGroup("/rooms").AddEndpointFilter(ApplicationRequestFilter.InvokeAsync);
    rooms.MapPost("", RoomEndpoints.CreateAsync)
        .Produces<RoomCommandResponse>().Produces(400).Produces(401).Produces(409).Produces(503)
        .WithSummary("Create a room")
        .WithDescription("Creates a lobby for the current session and returns its invitation code and settings.");
    rooms.MapPost("/{code}/join", RoomEndpoints.JoinAsync)
        .Produces<RoomCommandResponse>().Produces(400).Produces(401).Produces(404).Produces(409).Produces(503)
        .WithSummary("Join a room")
        .WithDescription("Joins a lobby by six-character code or returns the session's existing membership.");
    rooms.MapGet("/{code}", RoomEndpoints.GetAsync)
        .Produces<RoomSnapshot>().Produces(400).Produces(401).Produces(403).Produces(404).Produces(503)
        .WithSummary("Get a personalized room snapshot")
        .WithDescription("Returns the current member, host, members, settings and room version for a room member.");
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
    var reviews = api.MapGroup("/rooms/{code}/rounds/{roundId}/reviews")
        .AddEndpointFilter(ApplicationRequestFilter.InvokeAsync);
    reviews.MapGet("/current", ReviewEndpoints.GetCurrentAsync)
        .WithSummary("Get the active review")
        .WithDescription("Returns the active category's answers, review deadline, and voting eligibility for each answer.");
    reviews.MapPost("/{answerId}/votes", ReviewEndpoints.SubmitAsync)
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

    app.MapHub<GameHub>("/hubs/game", options => options.CloseOnAuthenticationExpiration = true)
        .RequireAuthorization();
    return app;
}

public partial class Program;
