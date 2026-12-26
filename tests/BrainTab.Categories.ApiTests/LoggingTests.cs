using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Api.Realtime;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using BrainTab.Categories.Infrastructure.Diagnostics;
using Moq;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

[NonParallelizable]
public class LoggingTests
{
    private static readonly string Secret = Guid.NewGuid().ToString("N");

    [Test]
    public async Task RoomLifecycleSweepOwnsItsDatabaseFailureAndClearsItsScope()
    {
        using var output = new StringWriter();
        var original = Console.Out;
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            await using var host = new WebApplicationFactory<Program>();
            var factory = host.Services.GetRequiredService<ILoggerFactory>();
            var database = factory.CreateLogger("Microsoft.EntityFrameworkCore.Database.Command");
            var lifecycle = new Mock<IRoomLifecycle>();
            var nextSweep = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var attempts = 0;
            lifecycle.Setup(x => x.SweepAsync(It.IsAny<CancellationToken>())).Returns(() =>
            {
                if (++attempts == 1)
                {
                    database.LogError(new EventId(20102), "Failed command {token}", Secret);
                    throw new TimeoutException(Secret);
                }
                nextSweep.TrySetResult();
                return Task.CompletedTask;
            });
            await using var services = new ServiceCollection().AddSingleton(lifecycle.Object).BuildServiceProvider();
            using var worker = new RoomLifecycleWorker(services.GetRequiredService<IServiceScopeFactory>(),
                new LifecycleSettings { WorkerIntervalSeconds = 1 }, factory.CreateLogger<RoomLifecycleWorker>(),
                TimeProvider.System, host.Services.GetRequiredService<WorkerHealthTracker>());
            await worker.StartAsync(CancellationToken.None);
            try { await nextSweep.Task.WaitAsync(TimeSpan.FromSeconds(15)); }
            finally { await worker.StopAsync(CancellationToken.None); }
            database.LogError(new EventId(20102), "Standalone command");
        }
        finally { Console.SetOut(original); }

        var events = Parse(output.ToString());
        var failure = events.Single(e => e.TryGetProperty("errorType", out var type) && type.GetString() == "TimeoutException");
        Assert.That(failure.GetProperty("workerName").GetString(), Is.EqualTo("RoomLifecycleWorker"));
        Assert.That(failure.GetProperty("errorCode").GetString(), Is.EqualTo("room_lifecycle_sweep_failed"));
        var standalone = events.Single(e => e.TryGetProperty("eventId", out var id) && id.GetInt32() == 20102);
        Assert.That(standalone.TryGetProperty("workerName", out _), Is.False);
    }

    [Test]
    public async Task HostWritesOneStructuredEventPerOperation()
    {
        var original = Console.Out;
        using var output = new StringWriter();
        string? expectedRelease = null;
        string? expectedRevision = null;
        try
        {
            Console.SetOut(output);
            await using var host = new WebApplicationFactory<Program>();
            var logger = host.Services.GetRequiredService<ILoggerFactory>().CreateLogger("BrainTab.Test");
            logger.LogInformation("Event {eventName}", "ProviderProbe");
            logger.LogError(new EventId(712, "ProbeFailed"), new InvalidOperationException(Secret), "Failure {token}", Secret);
            using var client = host.CreateClient();
            using var response = await client.GetAsync("/api/health?token=" + Secret);
            response.EnsureSuccessStatusCode();
            var health = await response.Content.ReadFromJsonAsync<JsonElement>();
            expectedRelease = health.GetProperty("releaseVersion").GetString();
            expectedRevision = health.GetProperty("revision").GetString();
        }
        finally
        {
            Console.SetOut(original);
        }

        Assert.That(expectedRelease, Is.Not.Empty);
        Assert.That(expectedRevision, Is.Not.Empty);
        Assert.That(output.ToString(), Does.Not.Contain(Secret));
        var events = Parse(output.ToString());
        Assert.That(events.Select(e => e.GetProperty("serviceInstanceId").GetString()).Distinct().Count(), Is.EqualTo(1));
        foreach (var entry in events)
        {
            Assert.That(entry.GetProperty("serviceName").GetString(), Is.EqualTo("braintab-categories-api"));
            Assert.That(entry.GetProperty("environment").GetString(), Is.Not.Empty);
            Assert.That(entry.GetProperty("serviceVersion").GetString(), Is.Not.Empty);
            Assert.That(entry.GetProperty("releaseVersion").GetString(), Is.EqualTo(expectedRelease));
            Assert.That(entry.GetProperty("revision").GetString(), Is.EqualTo(expectedRevision));
            Assert.That(entry.GetProperty("processRole").GetString(), Is.EqualTo("api"));
        }
        foreach (var name in new[] { "HostStarted", "ProviderProbe", "HostStopped" })
            Assert.That(events.Count(e => e.TryGetProperty("eventName", out var n) && n.GetString() == name), Is.EqualTo(1), name);
        var failure = events.Single(e => e.TryGetProperty("errorType", out var t) && t.GetString() == "InvalidOperationException");
        Assert.That(failure.GetProperty("eventId").GetInt32(), Is.EqualTo(712));
        Assert.That(failure.GetProperty("SourceContext").GetString(), Is.EqualTo("BrainTab.Test"));
    }

    [TestCase("migrate", "", "MigrationFailed")]
    [TestCase("migrate", "Host=127.0.0.1;Port=1;Username=test;Timeout=1", "MigrationFailed")]
    [TestCase("", "invalid-", "StartupFailed")]
    [TestCase("", "", "StartupFailed", true)]
    public async Task FailedProcessExitsWithOneSafeFatalEvent(string command, string connection, string expected,
        bool invalidCountryHeader = false)
    {
        var assembly = typeof(Program).Assembly.Location;
        var start = new ProcessStartInfo("dotnet")
        {
            WorkingDirectory = Path.GetDirectoryName(assembly)!,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        start.ArgumentList.Add(assembly);
        if (command.Length > 0) start.ArgumentList.Add(command);
        start.Environment["BRAINTAB_POSTGRESQL"] = command.Length == 0 && !invalidCountryHeader ? connection + Secret : connection;
        if (invalidCountryHeader)
            start.Environment["Deployment__CountryHeader"] = "Invalid Header " + Secret;
        start.Environment["BRAINTAB_POSTGRES_PASSWORD"] = Secret;
        using var process = Process.Start(start)!;
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        try
        {
            await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(20));
        }
        finally
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
        }

        Assert.That(process.ExitCode, Is.Not.Zero);
        Assert.That(await stderr, Is.Empty);
        var entry = Parse(await stdout).Single();
        Assert.That(entry.GetProperty("processRole").GetString(), Is.EqualTo(command.Length == 0 ? "api" : "migration"));
        Assert.That(entry.GetProperty("serviceInstanceId").GetString(), Is.Not.Empty);
        Assert.That(entry.GetProperty("eventName").GetString(), Is.EqualTo(expected));
        if (invalidCountryHeader)
            Assert.That(entry.GetProperty("errorType").GetString(), Is.EqualTo("InvalidCountryHeaderException"));
        Assert.That(entry.GetProperty("@l").GetString(), Is.EqualTo("Fatal"));
    }

    [TestCase(false)]
    [TestCase(true)]
    public async Task CorrelationScopesRestoreContextAfterUnwinding(bool cancel)
    {
        var original = Console.Out;
        using var output = new StringWriter();
        var id = Guid.NewGuid();
        var round = Guid.NewGuid();
        try
        {
            Console.SetOut(output);
            await using var host = new WebApplicationFactory<Program>();
            var logger = host.Services.GetRequiredService<ILoggerFactory>().CreateLogger("BrainTab.Test");
            using (logger.BeginScope(new Dictionary<string, object> { ["commandId"] = id, ["participantId"] = Secret }))
            {
                try
                {
                    using var inner = logger.BeginScope(new Dictionary<string, object>
                    {
                        ["roundId"] = round, ["roomId"] = Secret, ["commandName"] = Secret,
                        ["workerName"] = Secret, ["serviceName"] = Secret, ["outboxEventType"] = Secret,
                        ["errorCode"] = Secret, ["connectionId"] = Secret, ["payload"] = Secret
                    });
                    await Task.Yield();
                    logger.LogInformation("Probe {eventName}", "Inside");
                    if (cancel) throw new OperationCanceledException();
                    throw new InvalidOperationException();
                }
                catch (Exception ex) when (ex is OperationCanceledException or InvalidOperationException)
                {
                    logger.LogInformation("Probe {eventName}", "Outside");
                }
            }
            logger.LogInformation("Probe {eventName}", "After");
            using (logger.BeginScope(new Dictionary<string, object>
            {
                ["eventName"] = Secret, ["RoundId"] = Guid.Empty, ["attemptNumber"] = -1,
                ["commandOutcome"] = Secret, ["requestId"] = Secret
            }))
                logger.LogInformation("Unstructured probe");
        }
        finally { Console.SetOut(original); }

        var events = Parse(output.ToString());
        JsonElement Find(string name) => events.Single(e => e.GetProperty("eventName").GetString() == name);
        Assert.That(Find("Inside").GetProperty("roundId").GetGuid(), Is.EqualTo(round));
        foreach (var key in new[] { "workerName", "outboxEventType", "errorCode", "connectionId", "payload" })
            Assert.That(Find("Inside").TryGetProperty(key, out _), Is.False, key);
        Assert.That(Find("Inside").GetProperty("commandId").GetGuid(), Is.EqualTo(id));
        Assert.That(Find("Outside").GetProperty("commandId").GetGuid(), Is.EqualTo(id));
        Assert.That(Find("Outside").TryGetProperty("roundId", out _), Is.False);
        Assert.That(Find("After").TryGetProperty("commandId", out _), Is.False);
        var diagnostic = events.Single(e => e.TryGetProperty("SourceContext", out var source)
            && source.GetString() == "BrainTab.Test" && e.GetProperty("eventName").GetString() == "Diagnostic");
        Assert.That(diagnostic.TryGetProperty("roundId", out _), Is.False);
        Assert.That(diagnostic.TryGetProperty("attemptNumber", out _), Is.False);
    }

    private static JsonElement[] Parse(string output)
    {
        Assert.That(output, Does.Not.Contain(Secret));
        return output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line)).ToArray();
    }
}
