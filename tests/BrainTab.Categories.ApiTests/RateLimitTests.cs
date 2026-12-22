using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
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

    [Test]
    public async Task SaveLimitReturnsRetryAfterWithoutSharingQuotaAcrossSessionsOrOperations()
    {
        using var app = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("ApiRateLimits:SaveAnswer", "1");
            builder.ConfigureServices(services => services.AddAuthentication(options =>
            {
                options.DefaultAuthenticateScheme = Scheme;
                options.DefaultChallengeScheme = Scheme;
            }).AddScheme<AuthenticationSchemeOptions, HeaderAuthenticationHandler>(Scheme, _ => { }));
        });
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

    private static Task<HttpResponseMessage> SaveAsync(HttpClient client)
        => client.PutAsJsonAsync($"/api/rooms/ABC123/rounds/{Guid.NewGuid()}/answers/city",
            new { commandId = Guid.NewGuid(), answer = "Atina" });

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
