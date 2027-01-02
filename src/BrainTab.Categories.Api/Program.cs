using BrainTab.Categories.Application.Games.Commands.FinishGame;
using BrainTab.Categories.Application.Rooms.Commands.LeaveRoom;
using Microsoft.AspNetCore.Mvc;
using BrainTab.Categories.Application.Rounds.Commands.ContinueRound;
using BrainTab.Categories.Application.Rounds.Queries.GetRoundResults;
using BrainTab.Categories.Api.Authentication;
using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Api.Endpoints;
using BrainTab.Categories.Api.Filters;
using BrainTab.Categories.Api.Middleware;
using BrainTab.Categories.Api.Observability;
using BrainTab.Categories.Api.Observability.Logging;
using BrainTab.Categories.Api.Realtime;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Diagnostics;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Participants;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Application.Rooms.Queries.GetGameLanguages;
using BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;
using BrainTab.Categories.Application.Rounds.Commands.SubmitRoundAnswers;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Infrastructure.Persistence.Games;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using BrainTab.Categories.Infrastructure.Persistence.Participants;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.OpenApi;
using Npgsql;
using BrainTab.Categories.Api.Deployment;
using BrainTab.Categories.Api.HealthChecks;

if (args is ["healthcheck"])
    return await ReadinessProbe.RunAsync();

var migrating = args is ["migrate"];
using var bootstrap = HostLogging.CreateBootstrap(migrating);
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

    DeploymentHosting.RequireDatabase(builder.Configuration, postgres);
    using var logger = HostLogging.Configure(builder);
    var app = BuildApi(builder, postgres);
    app.Lifetime.ApplicationStarted.Register(() => logger.Information("Lifecycle {eventName}", "HostStarted"));
    app.Lifetime.ApplicationStopped.Register(() => logger.Information("Lifecycle {eventName}", "HostStopped"));
    await app.RunAsync();
    return 0;
}
catch (Exception error) when (error is not HostAbortedException)
{
    bootstrap.Fatal(error, "Lifecycle {eventName} {errorCode}", migrating ? "MigrationFailed" : "StartupFailed",
        migrating ? "migration_failed" : "startup_failed");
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
    builder.AddHostTelemetry(!string.IsNullOrWhiteSpace(postgres));
    builder.Services.AddSingleton<ICountryResolver>(new HeaderCountryResolver(builder.Configuration));
    builder.Services.AddGameCommandRateLimiting(builder.Configuration);
    var collectDiagnostics = builder.Configuration.GetValue<bool>("Diagnostics:Enabled");
    if (collectDiagnostics) builder.Services.AddSingleton<ClientDiagnostics>();
    builder.Services.AddSingleton<WorkerHealthTracker>();

    if (!string.IsNullOrWhiteSpace(postgres))
    {
        builder.Services.AddDbContext<CategoriesDbContext>(options => options.UseNpgsql(postgres).TracePostgresCommands());
        builder.Services.AddRoundExpiration();
        builder.Services.AddRoundReviews();
        builder.Services.AddScoped<GetRoundResultsHandler>();
        builder.Services.AddScoped<ContinueRoundHandler>();
        builder.Services.AddScoped<BrainTab.Categories.Application.Rounds.Commands.ChangeLetterPreview.ChangeLetterPreviewHandler>();
        builder.Services.AddOutboxProcessing<PlayerReadyOutboxHandler>();
        builder.Services.AddOutboxProcessing<RoundStartedOutboxHandler>();
        builder.Services.AddOutboxProcessing<ResultsReadyOutboxHandler>();
        builder.Services.AddOutboxProcessing<PlayerJoinedOutboxHandler>();
        builder.Services.AddOutboxProcessing<AnswersSubmittedOutboxHandler>();
        builder.Services.AddOutboxProcessing<RoundReviewStartedOutboxHandler>();
        builder.Services.AddOutboxProcessing<RoundReviewCompletedOutboxHandler>();
        builder.Services.AddOutboxProcessing();
        builder.Services.AddScoped<IGameStartedPublisher, SignalRGameStartedPublisher>();
        builder.Services.AddScoped<IGameStore, GameStore>();
        builder.Services.AddScoped<StartGameHandler>();
        builder.Services.AddScoped<ISaveAnswerStore, SaveAnswerStore>();
        builder.Services.AddScoped<SaveAnswerHandler>();
        builder.Services.AddScoped<ISubmitAnswersStore, SubmitAnswersStore>();
        builder.Services.AddScoped<SubmitSavedAnswersHandler>();
        builder.Services.AddScoped<RoomStore>();
        builder.Services.AddScoped<IRoomStore>(sp => sp.GetRequiredService<RoomStore>());
        builder.Services.AddScoped<IRoomLifecycle>(sp => sp.GetRequiredService<RoomStore>());
        builder.Services.AddScoped<LeaveRoomHandler>();
        builder.Services.AddScoped<FinishGameHandler>();
        builder.Services.AddSingleton(builder.Configuration.GetSection("RoomLifecycle").Get<LifecycleSettings>() ?? new());
        builder.Services.AddHostedService<RoomLifecycleWorker>();
        builder.Services.AddOutboxProcessing<LifecycleOutboxHandler>();
        builder.Services.AddScoped<CreateRoomHandler>();
        builder.Services.AddScoped<IGameLanguageCatalog>(sp => sp.GetRequiredService<RoomStore>());
        builder.Services.AddScoped<GetGameLanguagesHandler>();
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

    builder.Services.AddHttpRequestLogging();
    builder.Services.AddScoped<OperationContext>();
    var app = builder.Build();
    // Publish disabled gauges even when the database-free host creates no workers.
    _ = app.Services.GetRequiredService<WorkerHealthTracker>();
    app.UseRouting();
    app.Use(HostTelemetry.DescribeRequest);
    // Let the /index.html endpoint handle direct requests before static files.
    app.UseFrontendFiles();
    app.UseMiddleware<HttpRequestLoggingMiddleware>();
    app.UseMiddleware<RequestExceptionMiddleware>();
    app.UseAuthentication();
    app.UseAuthorization();
    app.UseMiddleware<ActiveGameTabMiddleware>();
    app.Use(async (context, next) =>
    {
        context.Response.Headers.CacheControl = "private, no-store";
        await next();
    });
    app.UseSwagger();
    app.UseSwaggerUI();

    var api = app.MapGroup("/api").WithTags("Game API");
    api.AddEndpointFilter<CommandRateLimitFilter>();
    api.AddEndpointFilter<CommandCorrelationFilter>();
    if (collectDiagnostics)
        api.MapPost("/diagnostics/v1", ClientDiagnostics.ReceiveAsync).AllowAnonymous();
    api.MapGet("/health", () =>
    {
        var versions = DeploymentHosting.Versions(app.Configuration);
        return TypedResults.Ok(new HealthResponse(
            versions.Revision,
            versions.ReleaseVersion,
            versions.BackendVersion,
            versions.FrontendVersion));
    })
        .AllowAnonymous()
        .WithSummary("Check API liveness")
        .WithDescription("Returns process status and the deployed revision without checking the database.");
    api.MapGet("/health/startup", DeploymentHosting.Startup)
        .AllowAnonymous()
        .WithSummary("Check host initialization without accessing the database")
        .WithDescription("Returns starting with HTTP 503 until the host is initialized, then started with HTTP 200.")
        .Produces<ProbeResponse>(200).Produces<ProbeResponse>(503);
    api.MapGet("/health/ready", DeploymentHosting.ReadinessAsync)
        .AllowAnonymous()
        .WithSummary("Check host initialization, database access and migrations")
        .WithDescription("Returns readiness and the deployed revision without exposing database diagnostics.")
        .Produces<ProbeResponse>(200).Produces<ProbeResponse>(503);

    api.MapGet("/profile", ParticipantEndpoints.GetAsync)
        .WithSummary("Get the participant profile")
        .WithDescription("Returns the current participant's nickname and optional avatar image key.");
    api.MapPost("/profile", ParticipantEndpoints.CreateAsync)
        .WithSummary("Create a participant profile")
        .WithDescription("Creates a participant profile from a nickname and optional avatar image key and returns the profile.");
    api.MapPost("/session/renew", ParticipantEndpoints.RenewAsync)
        .WithSummary("Renew the participant session")
        .WithDescription("Renews the participant session and returns the participant profile and expiration time.");

    api.MapGet("/game-languages", async ([FromServices] GetGameLanguagesHandler? handler, CancellationToken token) =>
        handler is null ? Results.StatusCode(503) : Results.Ok(await handler.HandleAsync(token)))
        .Produces<GameLanguageOption[]>().Produces(503)
        .WithSummary("List playable game languages")
        .WithDescription("Returns each available locale, its ordered alphabet and translated default categories. Use the locale when creating a room.");
    var rooms = api.MapGroup("/rooms").AddEndpointFilter(ApplicationRequestFilter.InvokeAsync);
    rooms.MapPost("", RoomEndpoints.CreateAsync)
        .WithMetadata(new CommandMetadata(GameCommand.CreateRoom))
        .Produces<RoomCommandResponse>().Produces(400).Produces(401).Produces(409).Produces(503)
        .WithSummary("Create a room")
        .WithDescription("Creates a lobby for the current session and returns its invitation code and settings.");
    rooms.MapPost("/{code}/join", RoomEndpoints.JoinAsync)
        .WithMetadata(new CommandMetadata(GameCommand.JoinRoom))
        .Produces<RoomCommandResponse>().Produces(400).Produces(401).Produces(404).Produces(409).Produces(503)
        .WithSummary("Join a room")
        .WithDescription("Joins a lobby by six-character code or returns the session's existing membership.");
    rooms.MapGet("/{code}", RoomEndpoints.GetAsync)
        .Produces<RoomSnapshot>().Produces(400).Produces(401).Produces(403).Produces(404).Produces(503)
        .WithSummary("Get a personalized room snapshot")
        .WithDescription("Returns the current room version, members, settings and personalized round for the session member. Read again after reconnecting to recover missed updates.");
    rooms.MapPost("/{code}/start", RoomEndpoints.StartAsync)
        .WithMetadata(new CommandMetadata(GameCommand.StartGame))
        .Produces<RoomCommandResponse>().Produces(400).Produces(401).Produces(403).Produces(404).Produces(409).Produces(503)
        .WithSummary("Start the game")
        .WithDescription("The host starts a lobby with at least two players. Returns the first round, letter and answer deadline. Retry with the same commandId to replay the response.");
    rooms.MapPost("/{code}/rounds/{roundId}/submit", RoundEndpoints.SubmitAsync)
        .WithMetadata(new CommandMetadata(GameCommand.SubmitAnswers))
        .Produces<SubmitAnswersResponse>().Produces(400).Produces(401).Produces(403).Produces(404).Produces(409).Produces(503)
        .WithSummary("Submit saved answers")
        .WithDescription("Finalizes the current player's saved answers. The last submission starts review. Retry with the same commandId to replay the acknowledgement.");
    rooms.MapPut("/{code}/rounds/{roundId}/answers/{columnId}", RoomEndpoints.SaveAnswerAsync)
        .WithMetadata(new CommandMetadata(GameCommand.SaveAnswer))
        .Produces<SaveAnswerResponse>().Produces(400).Produces(401).Produces(403).Produces(404).Produces(409).Produces(503)
        .WithSummary("Save an answer")
        .WithDescription("Saves one private draft cell before the deadline. Blank text clears it. Retry with the same commandId to replay the original acknowledgement.");
    var reviews = api.MapGroup("/rooms/{code}/rounds/{roundId}/reviews")
        .AddEndpointFilter(ApplicationRequestFilter.InvokeAsync);
    reviews.MapGet("/current", ReviewEndpoints.GetCurrentAsync)
        .WithSummary("Get the active review")
        .WithDescription("Returns the active category's answers, review deadline, and voting eligibility for each answer.");
    reviews.MapPost("/{answerId}/votes", ReviewEndpoints.SubmitAsync)
        .WithMetadata(new CommandMetadata(GameCommand.SubmitVote))
        .WithSummary("Submit a review vote")
        .WithDescription("Records an accept or reject vote for an answer and returns a vote acknowledgement.");
    rooms.MapGet("/{code}/rounds/{roundId}/results", RoomEndpoints.ResultsAsync)
        .Produces<RoundResults>().Produces(400).Produces(401).Produces(403).Produces(404).Produces(409).Produces(503)
        .WithSummary("Get round results")
        .WithDescription("Returns answer scores and reasons, participant totals, and the round ranking.");
    rooms.MapPost("/{code}/rounds/{roundId}/letter-preview", RoomEndpoints.ChangeLetterPreviewAsync)
        .WithMetadata(new CommandMetadata(GameCommand.ChangeLetterPreview))
        .Produces<RoomCommandResponse>().Produces(400).Produces(401).Produces(403).Produces(404).Produces(409).Produces(503)
        .WithSummary("Confirm or redraw a preview letter")
        .WithDescription("Only the room host may confirm the shared preview or draw one unused replacement before it expires.");
    rooms.MapPost("/{code}/rounds/{roundId}/continue", RoomEndpoints.ContinueAsync)
        .WithMetadata(new CommandMetadata(GameCommand.ConfirmNextRound))
        .Produces<ContinueRoundResult>().Produces(400).Produces(401).Produces(403).Produces(404).Produces(409).Produces(503)
        .WithSummary("Confirm continuation")
        .WithDescription("Records the participant's readiness for the next round and returns the continuation status.");
    rooms.MapPost("/{code}/finish", async (string code, CommandRequest request,
        [FromServices] FinishGameHandler? handler, CancellationToken token) =>
        handler == null ? Results.StatusCode(503) : Results.Ok(await handler.HandleAsync(code, request.CommandId, token)))
        .WithMetadata(new CommandMetadata(GameCommand.FinishGame))
        .WithSummary("Finish a game")
        .WithDescription("The host ends play without scoring an incomplete round.");
    rooms.MapPost("/{code}/leave", async (string code, CommandRequest request,
        [FromServices] LeaveRoomHandler? handler, CancellationToken token) =>
        handler == null ? Results.StatusCode(503) : Results.Ok(await handler.HandleAsync(code, request.CommandId, token)))
        .WithMetadata(new CommandMetadata(GameCommand.LeaveRoom))
        .WithSummary("Leave a room")
        .WithDescription("Ends the participant's room membership and returns a departure acknowledgement.");

    app.MapHub<GameHub>("/hubs/game", options => options.CloseOnAuthenticationExpiration = true)
        .RequireAuthorization();
    app.MapFrontend();
    return app;
}

public partial class Program;
