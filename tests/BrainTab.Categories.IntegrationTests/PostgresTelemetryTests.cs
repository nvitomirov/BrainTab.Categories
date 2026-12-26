using System.Diagnostics;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using NUnit.Framework;
using OpenTelemetry;
using OpenTelemetry.Metrics;
using OpenTelemetry.Trace;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests;

[NonParallelizable]
public sealed class PostgresTelemetryTests
{
    [Test]
    public async Task SaturatedPoolReportsUsageAndCapacityWithoutItsPrivateName()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var connection = new Npgsql.NpgsqlConnectionStringBuilder(postgres.GetConnectionString())
            { MaxPoolSize = 1, ApplicationName = "private-pool-marker" };
        var exported = new List<Metric>();
        using var host = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("BRAINTAB_POSTGRESQL", "");
            builder.ConfigureServices(services =>
                services.AddOpenTelemetry().WithMetrics(m => m.AddInMemoryExporter(exported)));
        });
        var provider = host.Services.GetRequiredService<MeterProvider>();
        var instruments = new System.Collections.Concurrent.ConcurrentDictionary<string, bool>();
        using var listener = new System.Diagnostics.Metrics.MeterListener();
        listener.InstrumentPublished = (instrument, _) =>
        {
            if (instrument.Meter.Name == "Npgsql") instruments.TryAdd(instrument.Name, true);
        };
        listener.Start();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await using var source = Npgsql.NpgsqlDataSource.Create(connection.ConnectionString);
        await using var held = await source.OpenConnectionAsync(timeout.Token);
        var waiting = source.OpenConnectionAsync(timeout.Token).AsTask();
        Assert.That(waiting.IsCompleted, Is.False);
        Assert.That(provider.ForceFlush(), Is.True);
        var names = exported.Where(m => m.MeterName == "Npgsql").Select(m => m.Name).ToArray();
        await held.CloseAsync();
        await using var recovered = await waiting;
        await using var command = recovered.CreateCommand();
        command.CommandText = "SELECT 1";
        Assert.That(await command.ExecuteScalarAsync(timeout.Token), Is.EqualTo(1));
        Assert.That(provider.ForceFlush(), Is.True);
        var available = string.Join(", ", instruments.Keys.Order());
        Assert.That(names, Does.Contain("db.client.connection.count"), available);
        Assert.That(names, Does.Contain("db.client.connection.max"), available);
        foreach (var metric in exported.Where(m => m.MeterName == "Npgsql"))
            foreach (var point in metric.GetMetricPoints())
                foreach (var tag in point.Tags)
                    Assert.That(tag.Key, Is.AnyOf("db.client.connection.state", "db.system.name"));
    }

    [Test]
    public async Task ConnectionAcquisitionIncludesTheWaitForAnOccupiedSlot()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var connection = new Npgsql.NpgsqlConnectionStringBuilder(postgres.GetConnectionString())
            { MaxPoolSize = 1, ApplicationName = "private-acquisition-test" };
        var exported = new List<Metric>();
        using var host = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("BRAINTAB_POSTGRESQL", connection.ConnectionString);
            builder.ConfigureServices(services =>
            {
                foreach (var worker in services.Where(d => d.ServiceType == typeof(IHostedService)
                    && d.ImplementationType?.Namespace?.StartsWith("BrainTab.") == true).ToArray())
                    services.Remove(worker);
                services.AddOpenTelemetry().WithMetrics(m => m.AddInMemoryExporter(exported));
            });
        });
        var provider = host.Services.GetRequiredService<MeterProvider>();
        using var holder = host.Services.CreateScope();
        using var borrower = host.Services.CreateScope();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var first = holder.ServiceProvider.GetRequiredService<CategoriesDbContext>().Database;
        var second = borrower.ServiceProvider.GetRequiredService<CategoriesDbContext>().Database;
        await first.OpenConnectionAsync(timeout.Token);
        var waiting = second.OpenConnectionAsync(timeout.Token);
        await Task.Delay(150, timeout.Token);
        Assert.That(waiting.IsCompleted, Is.False);
        await first.CloseConnectionAsync();
        await waiting;
        await second.CloseConnectionAsync();
        Assert.That(provider.ForceFlush(), Is.True);
        var metric = exported.SingleOrDefault(m => m.Name == "database_connection_acquisition_seconds");
        Assert.That(metric, Is.Not.Null, "No EF acquisition duration for the blocked borrower");
        foreach (var point in metric!.GetMetricPoints())
        {
            Assert.That(point.Tags.Count, Is.Zero);
            Assert.That(point.GetHistogramCount(), Is.EqualTo(2));
            Assert.That(point.GetHistogramSum(), Is.GreaterThanOrEqualTo(0.1));
        }
    }

    [TestCase(false)]
    [TestCase(true)]
    public async Task OneParameterizedCommandProducesOneSafeChildSpanAndMeasurement(bool fail)
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var spans = new List<Activity>();
        var metrics = new List<Metric>();
        using var host = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("BRAINTAB_POSTGRESQL", postgres.GetConnectionString());
            builder.ConfigureServices(services =>
            {
                // Keep worker polling out of the command count.
                foreach (var worker in services.Where(d => d.ServiceType == typeof(IHostedService)
                    && d.ImplementationType?.Namespace?.StartsWith("BrainTab.") == true).ToArray())
                    services.Remove(worker);
                services.AddScoped<IGameLanguageCatalog>(sp =>
                    new TestCatalog(sp.GetRequiredService<CategoriesDbContext>(), fail));
                services.AddOpenTelemetry().WithTracing(t => t.AddInMemoryExporter(spans))
                    .WithMetrics(m => m.AddInMemoryExporter(metrics));
            });
        });
        using var client = host.CreateClient();
        using var response = await client.GetAsync("/api/game-languages");
        Assert.That((int)response.StatusCode, Is.EqualTo(fail ? 500 : 200));
        Assert.That(() => spans.Count, Is.EqualTo(2).After(2000, 10));
        host.Services.GetRequiredService<TracerProvider>().ForceFlush();
        host.Services.GetRequiredService<MeterProvider>().ForceFlush();

        var server = spans.Single(a => a.Kind == ActivityKind.Server);
        var command = spans.Single(a => a.Kind == ActivityKind.Client);
        Assert.That(command.TraceId, Is.EqualTo(server.TraceId));
        Assert.That(command.ParentSpanId, Is.EqualTo(server.SpanId));
        Assert.That(command.GetTagItem("db.system.name"), Is.EqualTo("postgresql"));
        Assert.That(command.Status, Is.EqualTo(fail ? ActivityStatusCode.Error : ActivityStatusCode.Unset));
        Assert.That(command.Events, Is.Empty);
        foreach (var span in spans)
        {
            Check(span.DisplayName + span.OperationName + span.StatusDescription);
            foreach (var tag in span.TagObjects) Check(tag.ToString());
        }
        var duration = metrics.Single(m => m.Name == "db.client.operation.duration");
        Assert.That(duration.Unit, Is.EqualTo("s"));
        long count = 0;
        foreach (var point in duration.GetMetricPoints()) count += point.GetHistogramCount();
        Assert.That(count, Is.EqualTo(1));
        foreach (var metric in metrics)
            foreach (var point in metric.GetMetricPoints())
                foreach (var tag in point.Tags) Check(tag.ToString());
    }

    private static void Check(string value)
        => Assert.That(value, Does.Not.Contain("private-marker").And.Not.Contain("ZXQPJK")
            .And.Not.Contain("SELECT").And.Not.Contain("Host=").And.Not.Contain("Password="));

    private sealed class TestCatalog(CategoriesDbContext database, bool fail) : IGameLanguageCatalog
    {
        public async Task<IReadOnlyList<GameLanguage>> ReadLanguagesAsync(CancellationToken cancellationToken)
        {
            var code = "ZXQPJK";
            var divisor = fail ? 0 : 1;
            await database.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT {code}::text, 1 / {divisor} /* private-marker */", cancellationToken);
            return [];
        }
    }
}
