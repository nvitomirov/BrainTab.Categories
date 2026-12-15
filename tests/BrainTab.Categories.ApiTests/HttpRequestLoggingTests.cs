using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

[NonParallelizable]
public class HttpRequestLoggingTests
{
    private static readonly string Marker = Guid.NewGuid().ToString("N");

    [Test]
    public async Task ParallelRequestsKeepDistinctTraceIdsAndOnlyExposeTemplates()
    {
        var traces = new[] { ActivityTraceId.CreateRandom().ToString(), ActivityTraceId.CreateRandom().ToString() };
        var events = await Capture(async client =>
        {
            await Task.WhenAll(traces.Select(async trace =>
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/rooms/{Marker}/resync?token={Marker}");
                request.Headers.Add("traceparent", $"00-{trace}-{ActivitySpanId.CreateRandom()}-01");
                request.Headers.Add("Authorization", "Bearer " + Marker);
                request.Headers.Add("Cookie", "__Host-braintab-session=" + Marker);
                using var response = await client.SendAsync(request);
                response.EnsureSuccessStatusCode();
            }));
        });

        Assert.That(events, Has.Length.EqualTo(2));
        Assert.That(events.Select(e => e.GetProperty("@tr").GetString()), Is.EquivalentTo(traces));
        foreach (var e in events)
        {
            Assert.That(e.GetProperty("@sp").GetString(), Has.Length.EqualTo(16));
            Assert.That(e.GetProperty("eventId").GetInt32(), Is.Positive);
            Assert.That(e.GetProperty("requestMethod").GetString(), Is.EqualTo("GET"));
            Assert.That(e.GetProperty("routeTemplate").GetString(), Is.EqualTo("/api/rooms/{code}/resync"));
            Assert.That(e.GetProperty("statusCode").GetInt32(), Is.EqualTo(200));
            Assert.That(e.GetProperty("durationMs").GetDouble(), Is.GreaterThanOrEqualTo(0));
            Assert.That(e.GetProperty("outcome").GetString(), Is.EqualTo("Success"));
        }
    }

    [Test]
    public async Task RecordsFilterRejectionsErrorsAndNegotiationButSkipsHealthyProbesAndSwagger()
    {
        var events = await Capture(async client =>
        {
            await client.GetAsync("/api/health");
            await client.GetAsync("/swagger/index.html");
            await client.GetAsync("/swagger/v1/swagger.json");
            await client.GetAsync("/swagger/" + Marker);
            await client.GetAsync("/api/profile");
            await client.PostAsync("/hubs/game/negotiate?negotiateVersion=1", null);
            await client.PutAsJsonAsync($"/api/rooms/{Marker}/rounds/{Guid.NewGuid()}/answers/{Marker}",
                new { commandId = Guid.Empty, answer = Marker });
        });
        Assert.That(events.Select(e => e.GetProperty("statusCode").GetInt32()), Is.EqualTo(new[] { 404, 503, 401, 400 }));
        Assert.That(events[0].GetProperty("routeTemplate").GetString(), Is.EqualTo("unmatched"));
        Assert.That(events[1].GetProperty("@l").GetString(), Is.EqualTo("Error"));
        Assert.That(events[2].GetProperty("routeTemplate").GetString(), Is.EqualTo("/hubs/game/negotiate"));
    }

    [Test]
    public async Task OptionsCanDisableRequestsOrIncludeProbes()
    {
        var disabled = await Capture(client => client.GetAsync("/api/profile"), "Enabled", "false");
        Assert.That(disabled, Is.Empty);
        var health = await Capture(client => client.GetAsync("/api/health"), "LogSuccessfulHealthChecks", "true");
        Assert.That(health, Has.Length.EqualTo(1));
        var swagger = await Capture(client => client.GetAsync("/swagger/index.html"), "LogSuccessfulSwaggerRequests", "true");
        Assert.That(swagger.Single().GetProperty("routeTemplate").GetString(), Is.EqualTo("swagger"));
    }

    private static async Task<JsonElement[]> Capture(Func<HttpClient, Task> send, string? option = null, string? value = null)
    {
        var original = Console.Out;
        using var output = new StringWriter();
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            {
                if (option != null) builder.UseSetting("Logging:HttpRequests:" + option, value);
            });
            using var client = factory.CreateClient(new() { AllowAutoRedirect = false });
            await send(client);
        }
        finally
        {
            Console.SetOut(original);
        }

        var json = output.ToString();
        Assert.That(json, Does.Not.Contain(Marker));
        return json.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line))
            .Where(e => e.GetProperty("eventName").GetString() == "HttpRequestCompleted").ToArray();
    }
}
