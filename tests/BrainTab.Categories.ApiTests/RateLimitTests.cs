using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using BrainTab.Categories.Api.Filters;
using BrainTab.Categories.Api.Observability.Logging;
using Microsoft.Extensions.Configuration;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public sealed class RateLimitTests
{
    private const string Scheme = "RateLimitTests";

    [TestCase("/api/rooms", "POST", 5)]
    [TestCase("/api/rooms/ABC123/join", "POST", 10)]
    [TestCase("/api/rooms/ABC123/leave", "POST", 30)]
    [TestCase("/api/rooms/ABC123/rounds/11111111-1111-1111-1111-111111111111/answers/city", "PUT", 120)]
    public async Task DefaultOperationQuotaAllowsTheLimitAndRejectsTheNextRequest(
        string path, string method, int permitLimit)
    {
        using var app = Host();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Participant", Guid.NewGuid().ToString());

        for (var attempt = 0; attempt < permitLimit; attempt++)
        {
            using var accepted = await CommandAsync(client, path, method);
            Assert.That(accepted.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable),
                $"request {attempt + 1} of {permitLimit}");
        }

        using var rejected = await CommandAsync(client, path, method);
        Assert.That((int)rejected.StatusCode, Is.EqualTo(429));
        Assert.That(rejected.Headers.RetryAfter?.Delta, Is.GreaterThan(TimeSpan.Zero));
    }

    [Test]
    public void InactivePartitionsExpireAndTheStorageStaysBounded()
    {
        var settings = new Dictionary<string, string?>
        {
            ["ApiRateLimits:MaxPartitions"] = "2"
        };
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 22, 23, 0, 0, TimeSpan.Zero));
        var limiter = new GameCommandRateLimiter(configuration, clock);

        Assert.That(limiter.TryAcquire(Guid.NewGuid(), GameCommand.SaveAnswer, out _), Is.True);
        Assert.That(limiter.TryAcquire(Guid.NewGuid(), GameCommand.SaveAnswer, out _), Is.True);
        Assert.That(limiter.TryAcquire(Guid.NewGuid(), GameCommand.SaveAnswer, out _), Is.True);
        Assert.That(limiter.ActivePartitionCount, Is.EqualTo(2));

        clock.Advance(TimeSpan.FromMinutes(2));
        Assert.That(limiter.TryAcquire(Guid.NewGuid(), GameCommand.SaveAnswer, out _), Is.True);
        Assert.That(limiter.ActivePartitionCount, Is.EqualTo(1));
    }

    [Test]
    public async Task SaveLimitReturnsRetryAfterWithoutSharingQuotaAcrossSessionsOrOperations()
    {
        using var app = Host(("ApiRateLimits:SaveAnswer", "1"));
        using var first = app.CreateClient();
        first.DefaultRequestHeaders.Add("X-Test-Participant", Guid.NewGuid().ToString());

        using var accepted = await SaveAsync(first);
        Assert.That(accepted.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));

        using var rejected = await SaveAsync(first);
        Assert.That((int)rejected.StatusCode, Is.EqualTo(429));
        Assert.That(rejected.Headers.RetryAfter?.Delta, Is.GreaterThan(TimeSpan.Zero));
        var problem = await rejected.Content.ReadFromJsonAsync<Dictionary<string, string>>();
        Assert.That(problem?["code"], Is.EqualTo("RATE_LIMITED"));
        Assert.That(problem?["error"], Is.Not.Empty);

        using var otherOperation = await first.PostAsJsonAsync("/api/rooms/ABC123/leave",
            new { commandId = Guid.NewGuid() });
        Assert.That(otherOperation.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));

        using var second = app.CreateClient();
        second.DefaultRequestHeaders.Add("X-Test-Participant", Guid.NewGuid().ToString());
        using var independent = await SaveAsync(second);
        Assert.That(independent.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
    }

    private static WebApplicationFactory<Program> Host(params (string Key, string Value)[] settings)
        => new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            foreach (var setting in settings) builder.UseSetting(setting.Key, setting.Value);
            builder.ConfigureServices(services => services.AddAuthentication(options =>
            {
                options.DefaultAuthenticateScheme = Scheme;
                options.DefaultChallengeScheme = Scheme;
            }).AddScheme<AuthenticationSchemeOptions, HeaderAuthenticationHandler>(Scheme, _ => { }));
        });

    private static Task<HttpResponseMessage> CommandAsync(HttpClient client, string path, string method)
    {
        var request = new HttpRequestMessage(new HttpMethod(method), path)
        {
            Content = JsonContent.Create(new { commandId = Guid.NewGuid(), answer = "Atina" })
        };
        return client.SendAsync(request);
    }

    private static Task<HttpResponseMessage> SaveAsync(HttpClient client)
        => client.PutAsJsonAsync($"/api/rooms/ABC123/rounds/{Guid.NewGuid()}/answers/city",
            new { commandId = Guid.NewGuid(), answer = "Atina" });

    private sealed class ManualTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
        public void Advance(TimeSpan duration) => now += duration;
    }

    private sealed class HeaderAuthenticationHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var value = Request.Headers["X-Test-Participant"].ToString();
            if (!Guid.TryParse(value, out var participant))
                return Task.FromResult(AuthenticateResult.NoResult());
            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, participant.ToString())], RateLimitTests.Scheme);
            return Task.FromResult(AuthenticateResult.Success(
                new AuthenticationTicket(new ClaimsPrincipal(identity), RateLimitTests.Scheme)));
        }
    }
}
