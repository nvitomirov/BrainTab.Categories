using System.Net;
using System.Text.Json;
using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Api.Deployment;

namespace BrainTab.Categories.Api.HealthChecks;

internal static class ReadinessProbe
{
    internal static async Task<int> RunAsync()
    {
        using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
        {
            Timeout = TimeSpan.FromSeconds(4)
        };
        try
        {
            using var response = await client.GetAsync("http://127.0.0.1:8080/api/health/ready");
            return await IsReadyAsync(response) ? 0 : 1;
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException)
        {
            return 1;
        }
    }

    internal static async Task<bool> IsReadyAsync(HttpResponseMessage response)
    {
        if (response.StatusCode != HttpStatusCode.OK ||
            !string.Equals(response.Content.Headers.ContentType?.MediaType, "application/json", StringComparison.OrdinalIgnoreCase))
            return false;

        try
        {
            var body = await response.Content.ReadFromJsonAsync<ProbeResponse>();
            return body is { Status: "ready" } &&
                (body.Revision == "unknown" || DeploymentHosting.IsCommitSha(body.Revision));
        }
        catch (JsonException)
        {
            return false;
        }
    }
}
