using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Npgsql;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests;

public sealed class DeploymentReadinessTests
{
    [Test]
    public async Task ReadinessRequiresTheExpectedSchemaAndSurvivesAHostRestart()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").WithDatabase("categories").Build();
        await postgres.StartAsync();
        var connection = postgres.GetConnectionString();
        using var app = CreateApp(connection);
        using var client = app.CreateClient();
        using var before = await client.GetAsync("/api/health/ready");
        Assert.That(before.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));

        var options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connection).Options;
        await using (var database = new CategoriesDbContext(options))
        {
            await database.Database.MigrateAsync();
            await database.Database.MigrateAsync();
        }

        using var ready = await client.GetAsync("/api/health/ready");
        Assert.That(ready.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        using var created = await client.PostAsJsonAsync("/api/profile", new { nickname = "Deployment test", avatar = "fox" });
        created.EnsureSuccessStatusCode();
        var profile = await created.Content.ReadFromJsonAsync<JsonElement>();
        var cookie = created.Headers.GetValues("Set-Cookie").Single(x => x.StartsWith("__Host-braintab-session=")).Split(';')[0];

        using var restarted = CreateApp(connection).WithWebHostBuilder(builder =>
            builder.ConfigureServices(services => services.AddHostedService<DuringStartup>()));
        using var restored = restarted.CreateClient(new() { HandleCookies = false });
        restored.DefaultRequestHeaders.Add("Cookie", cookie);
        using var restartedReady = await restored.GetAsync("/api/health/ready");
        Assert.That(restartedReady.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        var same = await restored.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.That(same.GetProperty("playerId").GetGuid(), Is.EqualTo(profile.GetProperty("playerId").GetGuid()));

        // Disconnect every application session without changing the container's mapped port.
        await using var admin = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(connection) { Database = "postgres" }.ConnectionString);
        await admin.OpenAsync();
        await using var offline = new NpgsqlCommand("""
            ALTER DATABASE categories ALLOW_CONNECTIONS false;
            SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'categories';
            """, admin);
        await offline.ExecuteNonQueryAsync();
        using var live = await restored.GetAsync("/api/health");
        Assert.That(live.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        var process = await live.Content.ReadFromJsonAsync<JsonElement>();
        Assert.That(process.GetProperty("status").GetString(), Is.EqualTo("ok"));
        Assert.That(process.GetProperty("mock").GetBoolean(), Is.False);
        var startup = await restored.GetFromJsonAsync<JsonElement>("/api/health/startup");
        Assert.That(startup.GetProperty("status").GetString(), Is.EqualTo("started"));
        using var unavailable = await restored.GetAsync("/api/health/ready");
        Assert.That(unavailable.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
        var body = await unavailable.Content.ReadAsStringAsync();
        Assert.That(body, Does.Not.Contain("Password").And.Not.Contain("Host=").And.Not.Contain("Exception"));
        await using var online = new NpgsqlCommand("ALTER DATABASE categories ALLOW_CONNECTIONS true", admin);
        await online.ExecuteNonQueryAsync();
        var recovered = await restored.GetFromJsonAsync<JsonElement>("/api/health/ready");
        Assert.That(recovered.GetProperty("status").GetString(), Is.EqualTo("ready"));
    }

    // Hold host startup open after the HTTP server starts, with a fully migrated database.
    private sealed class DuringStartup(IServer server) : IHostedLifecycleService
    {
        public async Task StartedAsync(CancellationToken token)
        {
            using var client = ((TestServer)server).CreateClient();
            using var live = await client.GetAsync("/api/health", token);
            Assert.That(live.StatusCode, Is.EqualTo(HttpStatusCode.OK));
            foreach (var (probe, status) in new[] { ("startup", "starting"), ("ready", "unavailable") })
            {
                using var response = await client.GetAsync("/api/health/" + probe, token);
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
                var body = await response.Content.ReadFromJsonAsync<JsonElement>(token);
                Assert.That(body.GetProperty("status").GetString(), Is.EqualTo(status));
            }
        }

        public Task StartingAsync(CancellationToken token) => Task.CompletedTask;
        public Task StartAsync(CancellationToken token) => Task.CompletedTask;
        public Task StoppingAsync(CancellationToken token) => Task.CompletedTask;
        public Task StopAsync(CancellationToken token) => Task.CompletedTask;
        public Task StoppedAsync(CancellationToken token) => Task.CompletedTask;
    }

    private static WebApplicationFactory<Program> CreateApp(string connection)
        => new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("BRAINTAB_POSTGRESQL", connection);
            builder.UseSetting("Deployment:RequireDatabase", "true");
        });
}
