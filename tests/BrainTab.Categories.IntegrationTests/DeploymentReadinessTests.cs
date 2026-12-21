using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests;

public sealed class DeploymentReadinessTests
{
    [Test]
    public async Task ReadinessRequiresTheExpectedSchemaAndSurvivesAHostRestart()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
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

        using var restarted = CreateApp(connection);
        using var restored = restarted.CreateClient(new() { HandleCookies = false });
        restored.DefaultRequestHeaders.Add("Cookie", cookie);
        using var restartedReady = await restored.GetAsync("/api/health/ready");
        Assert.That(restartedReady.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        var same = await restored.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.That(same.GetProperty("playerId").GetGuid(), Is.EqualTo(profile.GetProperty("playerId").GetGuid()));

        await postgres.StopAsync();
        using var live = await restored.GetAsync("/api/health");
        Assert.That(live.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        var process = await live.Content.ReadFromJsonAsync<JsonElement>();
        Assert.That(process.GetProperty("status").GetString(), Is.EqualTo("ok"));
        Assert.That(process.GetProperty("mock").GetBoolean(), Is.False);
        using var unavailable = await restored.GetAsync("/api/health/ready");
        Assert.That(unavailable.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
        var body = await unavailable.Content.ReadAsStringAsync();
        Assert.That(body, Does.Not.Contain("Password").And.Not.Contain("Host=").And.Not.Contain("Exception"));
    }

    private static WebApplicationFactory<Program> CreateApp(string connection)
        => new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("BRAINTAB_POSTGRESQL", connection);
            builder.UseSetting("Deployment:RequireDatabase", "true");
        });
}
