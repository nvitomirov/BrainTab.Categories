using System.Diagnostics;
using System.Diagnostics.Metrics;
using BrainTab.Categories.Api.Deployment;
using BrainTab.Categories.Api.Realtime;
using BrainTab.Categories.Api.Endpoints;
using BrainTab.Categories.Api.Observability.Logging;
using BrainTab.Categories.Application.Diagnostics;
using BrainTab.Categories.Infrastructure.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace BrainTab.Categories.Api.Observability;

internal static class HostTelemetry
{
    private const string ConnectionMeterName = "BrainTab.Categories.Postgres";
    private static readonly Meter ConnectionMeter = new(ConnectionMeterName);
    private static readonly Histogram<double> Acquisition =
        ConnectionMeter.CreateHistogram<double>("database_connection_acquisition_seconds", "s");

    private static readonly ActivitySource Database = new("BrainTab.Categories.PostgreSQL");

    public static void AddHostTelemetry(this WebApplicationBuilder builder, bool databaseConfigured)
    {
        var revision = DeploymentHosting.Revision(builder.Configuration);
        var traffic = !databaseConfigured ? "mock" :
            builder.Configuration["Observability:Traffic"] == "synthetic" ? "synthetic" : "live";

        if (databaseConfigured && builder.Configuration.GetValue<bool>("Observability:GameSnapshotReporter"))
            builder.Services.AddHostedService<GameSnapshotReporter>();

        if (!string.IsNullOrWhiteSpace(builder.Configuration["Observability:StatisticsConnection"]))
            builder.Services.AddHostedService<PostgresStatistics>();

        builder.Services.AddOpenTelemetry()
            .ConfigureResource(resource => resource
                .AddService(HostLogging.ServiceName, serviceVersion: revision, serviceInstanceId: HostLogging.InstanceId)
                .AddAttributes(new Dictionary<string, object>
                {
                    ["deployment.environment.name"] = HostLogging.SafeEnvironment(builder.Environment.EnvironmentName),
                    ["braintab.traffic"] = traffic
                }))
            .WithMetrics(metrics => metrics
                .AddMeter("System.Runtime", "Microsoft.AspNetCore.Hosting", "Npgsql", GameTelemetry.MeterName, WorkerHealthTracker.MeterName,
                    GameSnapshotReporter.MeterName, ConnectionMeterName, ClientDiagnostics.MeterName, GameHub.MeterName)
                .AddView(instrument => instrument.Meter.Name switch
                {
                    GameSnapshotReporter.MeterName => new MetricStreamConfiguration { TagKeys = ["phase"] },
                    GameHub.MeterName => new MetricStreamConfiguration { TagKeys = ["operation", "outcome"] },
                    "Microsoft.AspNetCore.Hosting" => new MetricStreamConfiguration
                    {
                        TagKeys = ["http.request.method", "http.route", "http.response.status_code"]
                    },
                    "Npgsql" when instrument.Name == "db.client.operation.duration" =>
                        new MetricStreamConfiguration { TagKeys = ["db.system.name"] },
                    ConnectionMeterName when instrument.Name == "database_connection_acquisition_seconds" =>
                        new ExplicitBucketHistogramConfiguration
                        {
                            Boundaries = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
                            TagKeys = []
                        },
                    "Npgsql" when instrument.Name == "db.client.connection.wait_time" =>
                        new ExplicitBucketHistogramConfiguration
                        {
                            Boundaries = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
                            TagKeys = []
                        },
                    "Npgsql" when instrument.Name == "db.client.connection.count" =>
                        new MetricStreamConfiguration { TagKeys = ["db.client.connection.state"] },
                    "Npgsql" when instrument.Name is "db.client.connection.max"
                        or "db.client.connection.npgsql.pending_requests" or "db.client.connection.npgsql.timeouts" =>
                        new MetricStreamConfiguration { TagKeys = [] },
                    "Npgsql" => MetricStreamConfiguration.Drop,
                    GameTelemetry.MeterName when instrument.Name is "game_command_duration_seconds"
                        or "outbox_dispatch_duration_seconds" => new ExplicitBucketHistogramConfiguration
                        {
                            Boundaries = [0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 10],
                            TagKeys = instrument.Name == "game_command_duration_seconds"
                                ? ["command", "outcome"] : ["outcome"]
                        },
                    GameTelemetry.MeterName when instrument.Name == "game_round_transition_delay_seconds" =>
                        new ExplicitBucketHistogramConfiguration
                        {
                            Boundaries = [0.1, 0.5, 1, 2, 3, 5, 10],
                            TagKeys = []
                        },
                    GameTelemetry.MeterName => new MetricStreamConfiguration { TagKeys = [] },
                    _ => null
                }))
            .WithTracing(traces => traces.AddSource("Microsoft.AspNetCore", Database.Name));
    }

    public static async Task DescribeRequest(HttpContext context, RequestDelegate next)
    {
        var span = Activity.Current;
        if (span is null)
        {
            await next(context);
            return;
        }

        span.TraceStateString = null;
        foreach (var pair in span.Baggage.ToArray()) span.SetBaggage(pair.Key, null);
        var route = (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText;
        if (route is null or "{*path:nonfile}") route = "unmatched";
        var method = context.Request.Method switch
        {
            "GET" or "POST" or "PUT" or "DELETE" or "PATCH" or "OPTIONS" or "HEAD" or "TRACE" or "CONNECT"
                => context.Request.Method,
            _ => "_OTHER"
        };
        span.DisplayName = $"{method} {route}";
        span.SetTag("http.request.method", method);
        span.SetTag("http.route", route);
        await next(context);
        var status = context.Response.StatusCode;
        span.SetTag("http.response.status_code", status);
        if (status >= 500) span.SetStatus(ActivityStatusCode.Error);
    }

    // Read only the terminal EF event. Driver spans can include SQL text and exception details.
    public static void TracePostgresCommands(this DbContextOptionsBuilder options)
        => options.LogTo((id, _) => id == RelationalEventId.ConnectionOpened ||
            id == RelationalEventId.CommandExecuted ||
            id == RelationalEventId.CommandError || id == RelationalEventId.CommandCanceled, data =>
        {
            if (data is ConnectionEndEventData opened && data.EventId == RelationalEventId.ConnectionOpened)
            {
                // Includes pool contention and opening overhead. Never read connection details.
                Acquisition.Record(opened.Duration.TotalSeconds);
                return;
            }
            if (data is not CommandEndEventData command) return;
            using var span = Database.StartActivity("PostgreSQL", ActivityKind.Client,
                Activity.Current?.Context ?? default, startTime: command.StartTime);
            if (span is null) return;
            span.SetTag("db.system.name", "postgresql");
            span.SetEndTime((command.StartTime + command.Duration).UtcDateTime);
            if (data.EventId == RelationalEventId.CommandError) span.SetStatus(ActivityStatusCode.Error);
            if (data.EventId == RelationalEventId.CommandCanceled) span.SetTag("error.type", "cancelled");
        });
}
