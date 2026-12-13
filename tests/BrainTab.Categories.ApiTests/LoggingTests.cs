using System.Diagnostics;
using System.Text.Json;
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
    public async Task HostWritesOneStructuredEventPerOperation()
    {
        var original = Console.Out;
        using var output = new StringWriter();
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
        }
        finally
        {
            Console.SetOut(original);
        }

        var events = Parse(output.ToString());
        foreach (var name in new[] { "HostStarted", "ProviderProbe", "HostStopped" })
            Assert.That(events.Count(e => e.TryGetProperty("eventName", out var n) && n.GetString() == name), Is.EqualTo(1), name);
        var failure = events.Single(e => e.TryGetProperty("errorType", out var t) && t.GetString() == "InvalidOperationException");
        Assert.That(failure.GetProperty("eventId").GetInt32(), Is.EqualTo(712));
        Assert.That(failure.GetProperty("SourceContext").GetString(), Is.EqualTo("BrainTab.Test"));
    }

    [TestCase("migrate", "", "MigrationFailed")]
    [TestCase("migrate", "Host=127.0.0.1;Port=1;Username=test;Timeout=1", "MigrationFailed")]
    [TestCase("", "invalid-", "StartupFailed")]
    public async Task FailedProcessExitsWithOneSafeFatalEvent(string command, string connection, string expected)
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
        start.Environment["BRAINTAB_POSTGRESQL"] = command.Length == 0 ? connection + Secret : connection;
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
        Assert.That(entry.GetProperty("eventName").GetString(), Is.EqualTo(expected));
        Assert.That(entry.GetProperty("@l").GetString(), Is.EqualTo("Fatal"));
    }

    private static JsonElement[] Parse(string output)
    {
        Assert.That(output, Does.Not.Contain(Secret));
        return output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line)).ToArray();
    }
}
