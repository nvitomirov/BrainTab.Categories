using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public sealed class DeploymentHostingTests
{
    private string _webRoot = null!;

    [SetUp]
    public void CreateStaticSite()
    {
        _webRoot = Directory.CreateTempSubdirectory("categories-hosting-").FullName;
        Directory.CreateDirectory(Path.Combine(_webRoot, "assets"));
        File.WriteAllText(Path.Combine(_webRoot, "index.html"), "<html>Categories deployment</html>");
        File.WriteAllText(Path.Combine(_webRoot, "assets", "app-abc123.js"), "console.log('categories');");
        File.WriteAllText(Path.Combine(_webRoot, "assets", "index-Beepe-li.js"), "export default 1;");
        File.WriteAllText(Path.Combine(_webRoot, "assets", "app-abc123.css"), "body { color: green; }");
    }

    [TearDown]
    public void RemoveStaticSite() => Directory.Delete(_webRoot, recursive: true);

    private WebApplicationFactory<Program> CreateApp(params (string Key, string Value)[] settings)
        => new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseWebRoot(_webRoot);
            foreach (var (key, value) in settings) builder.UseSetting(key, value);
        });

    [TestCase("/")]
    [TestCase("/join/ABC123")]
    [TestCase("/room/ABC123")]
    public async Task ServesTheSpaOnNavigationRoutes(string path)
    {
        using var app = CreateApp();
        using var client = app.CreateClient();
        using var response = await client.GetAsync(path);
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        Assert.That(await response.Content.ReadAsStringAsync(), Does.Contain("Categories deployment"));
        Assert.That(response.Headers.CacheControl?.NoCache, Is.True);
    }

    [TestCase("index-Beepe-li.js", "javascript")]
    [TestCase("app-abc123.js", "javascript")]
    [TestCase("app-abc123.css", "text/css")]
    public async Task ServesVersionedAssetsWithLongLivedCaching(string filename, string contentType)
    {
        using var app = CreateApp();
        using var client = app.CreateClient();
        using var response = await client.GetAsync($"/assets/{filename}");
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        Assert.That(response.Content.Headers.ContentType?.MediaType, Does.Contain(contentType));
        Assert.That(response.Headers.CacheControl?.MaxAge, Is.EqualTo(TimeSpan.FromDays(365)));
        Assert.That(response.Headers.CacheControl?.ToString(), Does.Contain("immutable"));
    }

    [TestCase("/api/does-not-exist")]
    [TestCase("/api/does-not-exist.txt")]
    [TestCase("/hubs/does-not-exist")]
    [TestCase("/assets/missing.js")]
    [TestCase("/assets/missing")]
    [TestCase("/missing.css")]
    public async Task DoesNotHideMissingEndpointsOrAssetsWithTheSpa(string path)
    {
        using var app = CreateApp();
        using var client = app.CreateClient();
        using var response = await client.GetAsync(path);
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.NotFound));
        Assert.That(await response.Content.ReadAsStringAsync(), Does.Not.Contain("Categories deployment"));
    }

    [Test]
    public async Task LivenessReportsTheValidatedRevisionAndIsNotCached()
    {
        var revision = new string('a', 40);
        using var app = CreateApp(("RENDER_GIT_COMMIT", revision));
        using var client = app.CreateClient();
        using var response = await client.GetAsync("/api/health");
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.That(body.GetProperty("revision").GetString(), Is.EqualTo(revision));
        Assert.That(response.Headers.CacheControl?.NoStore, Is.True);
    }

    [Test]
    public async Task ReadinessDoesNotClaimSuccessWithoutABaseConfiguration()
    {
        using var app = CreateApp();
        using var client = app.CreateClient();
        using var response = await client.GetAsync("/api/health/ready");
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.That(body.GetProperty("status").GetString(), Is.EqualTo("unavailable"));
        Assert.That(response.Headers.CacheControl?.NoStore, Is.True);
    }

    [Test]
    public void DeploymentRequiresAnExplicitDatabaseConnection()
    {
        using var app = CreateApp(("Deployment:RequireDatabase", "true"));
        Assert.That(() => app.CreateClient(), Throws.Exception);
    }
}
