using System.Diagnostics;
using System.Text.Json;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests;

public class MigrationLoggingTests
{
    [Test]
    public async Task SuccessfulMigrationEmitsOneCompletionAndExitsCleanly()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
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
        start.ArgumentList.Add("migrate");
        start.Environment["BRAINTAB_POSTGRESQL"] = postgres.GetConnectionString();
        start.Environment.Remove("BRAINTAB_POSTGRES_PASSWORD");
        using var process = Process.Start(start)!;
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        try
        {
            await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(60));
        }
        finally
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
        }

        Assert.That(process.ExitCode, Is.Zero);
        Assert.That(await stderr, Is.Empty);
        using var json = JsonDocument.Parse(await stdout);
        Assert.That(json.RootElement.GetProperty("eventName").GetString(), Is.EqualTo("MigrationCompleted"));
    }
}
