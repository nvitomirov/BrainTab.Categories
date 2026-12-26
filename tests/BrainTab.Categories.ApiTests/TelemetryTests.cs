using System.Data.Common;
using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Net.Http.Json;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using NUnit.Framework;
using OpenTelemetry;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace BrainTab.Categories.ApiTests;

[NonParallelizable, FixtureLifeCycle(LifeCycle.InstancePerTestCase)]
public sealed class TelemetryTests
{
    private const string Marker = "private-marker";
    private const string Revision = "1234567890abcdef1234567890abcdef12345678";
    private readonly List<Metric> metrics = [];
    private readonly List<Activity> spans = [];

    private WebApplicationFactory<Program> Host(string? connection = null, string? traffic = null)
        => new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("BRAINTAB_POSTGRESQL", connection ?? "");
            builder.UseSetting("BRAINTAB_BUILD_REVISION", Revision);
            builder.UseSetting("Observability:Traffic", traffic ?? "");
            builder.ConfigureServices(services =>
            {
                foreach (var worker in services.Where(d => d.ServiceType == typeof(IHostedService)
                    && d.ImplementationType?.Namespace?.StartsWith("BrainTab.") == true).ToArray())
                    services.Remove(worker);
                if (connection != null)
                    services.AddDbContext<CategoriesDbContext>(options =>
                        options.AddInterceptors(new SkipOpen(), new SimulateCommand()));
                services.AddOpenTelemetry()
                    .WithTracing(t => t.AddInMemoryExporter(spans))
                    .WithMetrics(m => m.AddInMemoryExporter(metrics));
            });
        });

    [TestCase(null, "live", "mock")]
    [TestCase("Host=localhost", "synthetic", "synthetic")]
    [TestCase("Host=localhost", Marker, "live")]
    public void SignalsShareBoundedHostIdentity(string? connection, string traffic, string expected)
    {
        using var host = Host(connection, traffic);
        var traces = host.Services.GetRequiredService<TracerProvider>().GetResource();
        var meters = host.Services.GetRequiredService<MeterProvider>().GetResource();
        var tags = traces.Attributes.ToDictionary();
        Assert.That(tags["service.name"], Is.EqualTo("braintab-categories-api"));
        Assert.That(tags["service.version"], Is.EqualTo(Revision));
        Assert.That(tags["deployment.environment.name"], Is.EqualTo("Development"));
        Assert.That(tags["braintab.traffic"], Is.EqualTo(expected));
        Assert.That(tags["service.instance.id"], Is.Not.Empty);
        Assert.That(meters.Attributes, Is.EquivalentTo(traces.Attributes));
    }

    [Test]
    public void WorkerGaugesUseTheHostResourceAndOnlyTheWorkerDimension()
    {
        using var host = Host();
        var tracker = host.Services.GetRequiredService<WorkerHealthTracker>();
        var poll = tracker[WorkerName.OutboxWorker];
        poll.Start();
        poll.BeginPoll();
        poll.Succeeded(false);
        var provider = host.Services.GetRequiredService<MeterProvider>();
        Assert.That(provider.ForceFlush(), Is.True);
        Assert.That(provider.GetResource().Attributes.ToDictionary()["service.instance.id"], Is.Not.Empty);
        var gauges = metrics.Where(m => m.MeterName == WorkerHealthTracker.MeterName).ToArray();
        Assert.That(gauges, Has.Length.EqualTo(4));
        var values = new Dictionary<(string Gauge, string Worker), double>();
        foreach (var gauge in gauges)
        {
            foreach (var point in gauge.GetMetricPoints())
            {
                Assert.That(point.Tags.Count, Is.EqualTo(1));
                foreach (var tag in point.Tags)
                {
                    Assert.That(tag.Key, Is.EqualTo("worker"));
                    values.Add((gauge.Name, (string)tag.Value!), point.GetGaugeLastValueDouble());
                }
            }
        }
        Assert.That(values[("worker_enabled", "OutboxWorker")], Is.EqualTo(1));
        Assert.That(values[("worker_poll_status", "OutboxWorker")], Is.EqualTo(2));
        Assert.That(values[("worker_stalled", "OutboxWorker")], Is.Zero);
        Assert.That(values[("worker_last_success_timestamp_seconds", "OutboxWorker")],
            Is.EqualTo(poll.Read().LastSuccess!.Value.ToUnixTimeMilliseconds() / 1000d));
        Assert.That(values[("worker_enabled", "RoundExpirationWorker")], Is.Zero);
        Assert.That(values[("worker_enabled", "RoomLifecycleWorker")], Is.Zero);
    }

    [Test]
    public async Task HttpAndRuntimeReportSafeDimensionsAndUnits()
    {
        using var host = Host();
        using var client = host.CreateClient();
        var trace = ActivityTraceId.CreateRandom();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/rooms/ZXQPJK?token=" + Marker);
        request.Headers.Add("traceparent", $"00-{trace}-{ActivitySpanId.CreateRandom()}-01");
        request.Headers.Add("Cookie", "session=" + Marker);
        request.Headers.Add("Authorization", "Bearer " + Marker);
        request.Headers.Add("User-Agent", Marker);
        request.Headers.Add("baggage", "user=" + Marker);
        request.Headers.Add("tracestate", "vendor=" + Marker);
        using var response = await client.SendAsync(request);
        Assert.That((int)response.StatusCode, Is.EqualTo(503));
        // TestServer can deliver the response before the hosting activity stops.
        Assert.That(() => spans.Count, Is.EqualTo(1).After(2000, 10));
        using var second = await client.PostAsJsonAsync("/api/rooms", new { commandId = Guid.Empty, answer = Marker });
        Assert.That(() => spans.Count, Is.EqualTo(2).After(2000, 10));
        host.Services.GetRequiredService<TracerProvider>().ForceFlush();
        host.Services.GetRequiredService<MeterProvider>().ForceFlush();

        var server = spans.Single(a => a.TraceId == trace);
        Assert.That(server.Kind, Is.EqualTo(ActivityKind.Server));
        Assert.That(server.GetTagItem("http.route"), Is.EqualTo("/api/rooms/{code}"));
        Assert.That(server.GetTagItem("http.response.status_code"), Is.EqualTo(503));
        Assert.That(server.Status, Is.EqualTo(ActivityStatusCode.Error));
        Assert.That(metrics.Single(m => m.Name == "dotnet.process.memory.working_set").Unit, Is.EqualTo("By"));
        var http = metrics.Single(m => m.Name == "http.server.request.duration");
        Assert.That(http.Unit, Is.EqualTo("s"));
        long count = 0;
        foreach (var point in http.GetMetricPoints()) count += point.GetHistogramCount();
        Assert.That(count, Is.EqualTo(2));
        foreach (var span in spans)
        {
            Check(span.DisplayName + span.OperationName + span.StatusDescription + span.TraceStateString);
            foreach (var tag in span.TagObjects) Check(tag.ToString());
            foreach (var item in span.Baggage) Check(item.ToString());
            foreach (var e in span.Events)
            {
                Check(e.Name);
                foreach (var tag in e.Tags) Check(tag.ToString());
            }
        }
        foreach (var metric in metrics)
            foreach (var point in metric.GetMetricPoints())
                foreach (var tag in point.Tags) Check(tag.ToString());
    }

    [Test]
    public void ConnectionWaitIsMeasuredWithoutPoolOrQueryIdentifiers()
    {
        using var host = Host();
        using var driver = new Meter("Npgsql");
        var provider = host.Services.GetRequiredService<MeterProvider>();
        var wait = driver.CreateHistogram<double>("db.client.connection.wait_time", "s");
        wait.Record(0.25, new("db.client.connection.pool.name", Marker), new("db.query.text", Marker));
        Assert.That(provider.ForceFlush(), Is.True);
        var samples = metrics.Where(m => m.Name == wait.Name).ToArray();
        Assert.That(samples, Has.Length.EqualTo(1), "The connection wait histogram was dropped");
        Assert.That(samples[0].Unit, Is.EqualTo("s"));
        long count = 0;
        foreach (var point in samples[0].GetMetricPoints())
        {
            count += point.GetHistogramCount();
            Assert.That(point.Tags.Count, Is.Zero);
        }
        Assert.That(count, Is.EqualTo(1));
    }

    [Test]
    public async Task DiagnosticCountsAreAtomicAndBoundToTheHostRevision()
    {
        using var host = Host().WithWebHostBuilder(builder => builder.UseSetting("Diagnostics:Enabled", "true"));
        using var client = host.CreateClient();
        const string path = "/api/diagnostics/v1";
        var provider = host.Services.GetRequiredService<MeterProvider>();
        using var invalid = await client.PostAsJsonAsync(path, new
        {
            revision = Revision,
            events = new object[] { new { name = "round.answer_save_failed" },
                new { name = "signalr.resync_completed", value = 100, token = Marker } }
        });
        Assert.That((int)invalid.StatusCode, Is.EqualTo(400));
        using var stale = await client.PostAsJsonAsync(path, new
        {
            revision = new string('b', 40),
            events = new[] { new { name = "round.answer_save_failed" } }
        });
        Assert.That((int)stale.StatusCode, Is.EqualTo(400));
        using var valid = await client.PostAsJsonAsync(path, new
        {
            revision = Revision,
            events = new object[] { new { name = "round.answer_save_failed" },
                new { name = "signalr.resync_completed", value = 100 } }
        });
        Assert.That((int)valid.StatusCode, Is.EqualTo(202));
        Assert.That(provider.ForceFlush(), Is.True);
        Assert.That(provider.GetResource().Attributes.ToDictionary()["service.version"], Is.EqualTo(Revision));
        var counts = new Dictionary<string, long>();
        foreach (var point in metrics.Single(m => m.Name == "client_events_total").GetMetricPoints())
        {
            Assert.That(point.Tags.Count, Is.EqualTo(1));
            foreach (var tag in point.Tags)
            {
                Assert.That(tag.Key, Is.EqualTo("event"));
                counts.Add((string)tag.Value!, point.GetSumLong());
            }
        }
        Assert.That(counts.Count, Is.EqualTo(2));
        Assert.That(counts["round.answer_save_failed"], Is.EqualTo(1));
        Assert.That(counts["signalr.resync_completed"], Is.EqualTo(1));
    }

    [TestCase("signalr.delivery_received")]
    [TestCase("signalr.delivery_displayed")]
    [TestCase("signalr.recovery_succeeded")]
    [TestCase("signalr.recovery_failed")]
    [TestCase("signalr.recovery_cancelled")]
    [TestCase("signalr.recovery_replaced")]
    public async Task ClientSignalDurationsExcludePrivateAndInvalidFields(string name)
    {
        using var host = Host().WithWebHostBuilder(builder => builder.UseSetting("Diagnostics:Enabled", "true"));
        using var client = host.CreateClient();
        async Task<int> Submit(object item)
        {
            using var response = await client.PostAsJsonAsync("/api/diagnostics/v1",
                new { revision = Revision, events = new[] { item } });
            return (int)response.StatusCode;
        }
        Assert.That(await Submit(new { name, value = 150 }), Is.EqualTo(202));
        Assert.That(await Submit(new { name, value = -1 }), Is.EqualTo(400));
        Assert.That(await Submit(new { name, value = 0, playerId = Marker }), Is.EqualTo(400));
        Assert.That(await Submit(new { name }), Is.EqualTo(400));
    }

    [Test]
    public async Task DiagnosticsSaturationDoesNotBlockHealthChecks()
    {
        using var host = Host().WithWebHostBuilder(builder => builder.UseSetting("Diagnostics:Enabled", "true"));
        using var client = host.CreateClient();
        var batch = new { revision = Revision, events = new[] { new { name = "round.answer_save_failed" } } };
        for (var i = 0; i <= 120; i++)
        {
            using var response = await client.PostAsJsonAsync("/api/diagnostics/v1", batch);
            Assert.That((int)response.StatusCode, Is.EqualTo(i == 120 ? 429 : 202));
        }
        using var health = await client.GetAsync("/api/health");
        Assert.That(health.IsSuccessStatusCode, Is.True);
    }

    [TestCase(false, 404)]
    [TestCase(true, 202)]
    public async Task DiagnosticsRequireExplicitOptIn(bool enabled, int status)
    {
        using var host = Host().WithWebHostBuilder(builder =>
            builder.UseSetting("Diagnostics:Enabled", enabled.ToString()));
        using var client = host.CreateClient();
        using var response = await client.PostAsJsonAsync("/api/diagnostics/v1", new
        {
            revision = Revision,
            events = new[] { new { name = "performance.cls", value = 0.125 } }
        });
        Assert.That((int)response.StatusCode, Is.EqualTo(status));
    }

    [Test]
    public async Task DiagnosticsRejectUnknownFieldsWithoutEchoingPrivateContent()
    {
        using var host = Host().WithWebHostBuilder(builder =>
            builder.UseSetting("Diagnostics:Enabled", "true"));
        using var client = host.CreateClient();
        using var response = await client.PostAsJsonAsync("/api/diagnostics/v1", new
        {
            revision = Revision,
            events = new[] { new { name = "round.answer_save_failed", answer = Marker } }
        });
        Assert.That((int)response.StatusCode, Is.EqualTo(400));
        Assert.That(await response.Content.ReadAsStringAsync(), Does.Not.Contain(Marker));
        host.Services.GetRequiredService<TracerProvider>().ForceFlush();
        foreach (var span in spans)
            foreach (var tag in span.TagObjects) Check(tag.ToString());
    }

    [Test]
    public void DriverMetricsStripPoolNamesAndQueryDetails()
    {
        using var host = Host();
        using var driver = new Meter("Npgsql");
        var duration = driver.CreateHistogram<double>("db.client.operation.duration", "s");
        var provider = host.Services.GetRequiredService<MeterProvider>();
        duration.Record(0.15, new("db.client.connection.pool.name", Marker), new("db.query.text", Marker));
        provider.ForceFlush();
        var metric = metrics.Single(m => m.Name == duration.Name);
        Assert.That(metric.Unit, Is.EqualTo("s"));
        foreach (var point in metric.GetMetricPoints())
        {
            Assert.That(point.GetHistogramCount(), Is.EqualTo(1));
            foreach (var tag in point.Tags) Check(tag.ToString());
        }
    }

    [Test]
    public void OnlyOneSafeClientSpanPerCommandEvenOnDatabaseFailure()
    {
        using var host = Host("Host=localhost");
        using var scope = host.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<CategoriesDbContext>();
        using var parent = new Activity("request") { ActivityTraceFlags = ActivityTraceFlags.Recorded }.Start();
        db.Database.ExecuteSqlInterpolated($"SELECT {Marker} /* ZXQPJK */");
        Assert.Throws<InvalidOperationException>(() => db.Database.ExecuteSqlRaw("SELECT private-marker"));
        host.Services.GetRequiredService<TracerProvider>().ForceFlush();
        Assert.That(spans, Has.Count.EqualTo(2));
        Assert.That(spans.Select(a => a.Status), Is.EquivalentTo(new[] { ActivityStatusCode.Unset, ActivityStatusCode.Error }));
        foreach (var span in spans)
        {
            Assert.That(span.Kind, Is.EqualTo(ActivityKind.Client));
            Assert.That(span.ParentSpanId, Is.EqualTo(parent.SpanId));
            Assert.That(span.GetTagItem("db.system.name"), Is.EqualTo("postgresql"));
            Assert.That(span.Events, Is.Empty);
            Check(span.DisplayName + span.OperationName + span.StatusDescription);
            foreach (var tag in span.TagObjects) Check(tag.ToString());
        }
    }

    private sealed class SkipOpen : DbConnectionInterceptor
    {
        public override InterceptionResult ConnectionOpening(DbConnection connection, ConnectionEventData eventData,
            InterceptionResult result) => InterceptionResult.Suppress();
    }

    private sealed class SimulateCommand : DbCommandInterceptor
    {
        public override InterceptionResult<int> NonQueryExecuting(DbCommand command, CommandEventData eventData,
            InterceptionResult<int> result) => command.Parameters.Count == 0
                ? throw new InvalidOperationException(Marker)
                : InterceptionResult<int>.SuppressWithResult(1);
    }

    private static void Check(string text)
        => Assert.That(text, Does.Not.Contain(Marker).And.Not.Contain("ZXQPJK"));
}
