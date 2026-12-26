using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using BrainTab.Categories.Api.Deployment;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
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
        File.WriteAllText(Path.Combine(_webRoot, "index.html"), "<html lang=\"en\" data-default-language=\"en\">Categories deployment</html>");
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

    [Test]
    public async Task UsesOnlyTheConfiguredCountryHeaderForGetAndHead(
        [Values("/", "/index.html", "/join/ABC123", "/room/ABC123")] string path,
        [Values(false, true)] bool customHeader)
    {
        var header = customHeader ? "X-Viewer-Country" : "CF-IPCountry";
        using var app = CreateApp(("Deployment:CountryHeader", header));
        using var client = app.CreateClient();
        var ignored = customHeader ? "CF-IPCountry" : "X-Viewer-Country";
        (string[] Values, string Language)[] cases =
        [
            (["RS"], "sr-Latn"), (["DE"], "en"), (["rs"], "sr-Latn"), ([], "en"),
            (["RS", "RS"], "en"), (["RS", "DE"], "en"), (["RS, DE"], "en"),
            ([""], "en"), (["XX"], "en"), (["T1"], "en"), (["RS<script>"], "en")
        ];
        foreach (var (values, language) in cases)
        {
            var html = $"<html lang=\"{language}\" data-default-language=\"{language}\">Categories deployment</html>";
            foreach (var method in new[] { HttpMethod.Get, HttpMethod.Head })
            {
                using var request = new HttpRequestMessage(method, path);
                request.Headers.Add(ignored, language == "en" ? "RS" : "DE");
                if (values.Length > 0) request.Headers.Add(header.ToLowerInvariant(), values);
                using var response = await client.SendAsync(request);
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
                Assert.That(response.Headers.CacheControl?.Private, Is.True);
                Assert.That(response.Headers.CacheControl?.NoStore, Is.True);
                Assert.That(await response.Content.ReadAsStringAsync(), Is.EqualTo(method == HttpMethod.Get ? html : ""));
                Assert.That(response.Content.Headers.ContentLength, Is.EqualTo(Encoding.UTF8.GetByteCount(html)));
            }
        }
    }

    [Test]
    public void MissingCountryHeaderUsesCloudflare()
    {
        var resolver = new HeaderCountryResolver(new ConfigurationBuilder().Build());
        var headers = new HeaderDictionary { ["CF-IPCountry"] = "RS", ["X-Viewer-Country"] = "DE" };
        Assert.That(resolver.Resolve(headers), Is.EqualTo("RS"));
    }

    [TestCase("""["X-Viewer-Country", "CloudFront-Viewer-Country"]""")]
    [TestCase("""{"name":"X-Viewer-Country"}""")]
    [TestCase("[]")]
    [TestCase("{}")]
    [TestCase("null")]
    public void OnlyAMissingCountryHeaderMayUseTheDefault(string value)
    {
        using var json = new MemoryStream(Encoding.UTF8.GetBytes(
            "{\"Deployment\":{\"CountryHeader\":" + value + "}}"));
        var configuration = new ConfigurationBuilder().AddJsonStream(json).Build();
        Assert.Throws<InvalidCountryHeaderException>(() => new HeaderCountryResolver(configuration));
    }

    [Test]
    public void RejectsCountryHeaderWithBothANameAndChildren()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Deployment:CountryHeader"] = "X-Viewer-Country",
            ["Deployment:CountryHeader:0"] = "CloudFront-Viewer-Country"
        }).Build();
        Assert.Throws<InvalidCountryHeaderException>(() => new HeaderCountryResolver(configuration));
    }

    [TestCase("")]
    [TestCase(" ")]
    [TestCase("X-Country ")]
    [TestCase("Country:Code")]
    [TestCase("X-Country,CF-IPCountry")]
    [TestCase("Zemlja-Š")]
    public void RejectsInvalidCountryHeaderAtStartup(string name)
    {
        using var app = CreateApp(("Deployment:CountryHeader", name));
        Assert.That(() => app.CreateClient(), Throws.Exception);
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

    [TestCase("/api/rooms/GEOG42/resync")]
    [TestCase("/api/rooms/GEOG42/resync?phase=answering")]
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
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        Assert.That(response.Content.Headers.ContentType?.MediaType, Is.EqualTo("application/json"));
        Assert.That(response.Headers.Contains("X-Mock-Api"), Is.False);
        Assert.That(body.GetProperty("status").GetString(), Is.EqualTo("ok"));
        Assert.That(body.GetProperty("mock").GetBoolean(), Is.False);
        Assert.That(body.GetProperty("revision").GetString(), Is.EqualTo(revision));
        Assert.That(body.GetProperty("releaseVersion").GetString(), Is.EqualTo("0.1.0"));
        Assert.That(body.GetProperty("backendVersion").GetString(), Is.EqualTo("0.1.0"));
        Assert.That(body.GetProperty("frontendVersion").GetString(), Is.EqualTo("0.1.0"));
        Assert.That(response.Headers.CacheControl?.NoStore, Is.True);
    }

    [Test]
    public async Task StartupReportsInitializationWithoutDatabaseConfiguration()
    {
        var revision = new string('a', 40);
        using var app = CreateApp(("BRAINTAB_BUILD_REVISION", revision));
        using var client = app.CreateClient();
        using var response = await client.GetAsync("/api/health/startup");
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        Assert.That(response.Headers.CacheControl?.NoStore, Is.True);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.That(body.GetProperty("status").GetString(), Is.EqualTo("started"));
        Assert.That(body.GetProperty("revision").GetString(), Is.EqualTo(revision));
    }

    [TestCase("/api/health/startup")]
    [TestCase("/api/health/ready")]
    public async Task OpenApiDescribesBothProbeOutcomes(string path)
    {
        using var app = CreateApp();
        using var client = app.CreateClient();
        var document = await client.GetFromJsonAsync<JsonElement>("/swagger/v1/swagger.json");
        var responses = document.GetProperty("paths").GetProperty(path).GetProperty("get").GetProperty("responses");
        foreach (var code in new[] { "200", "503" })
            Assert.That(responses.GetProperty(code).GetProperty("content").TryGetProperty("application/json", out _), Is.True);
    }

    [Test]
    public async Task UntaggedLocalBuildReportsItsCompiledRevision()
    {
        var expected = Environment.GetEnvironmentVariable("EXPECTED_BUILD_REVISION");
        if (expected is null)
            Assert.Ignore("Dedicated build diagnostics test supplies expected checkout revision.");
        using var app = CreateApp();
        using var client = app.CreateClient();
        var body = await client.GetFromJsonAsync<JsonElement>("/api/health");
        Assert.That(body.GetProperty("revision").GetString(), Is.EqualTo(expected));
    }

    [Test]
    public async Task LivenessHidesAnInvalidRevision()
    {
        using var app = CreateApp(("BRAINTAB_BUILD_REVISION", "invalid-revision"));
        using var client = app.CreateClient();
        var body = await client.GetFromJsonAsync<JsonElement>("/api/health");
        Assert.That(body.GetProperty("revision").GetString(), Is.EqualTo("unknown"));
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
