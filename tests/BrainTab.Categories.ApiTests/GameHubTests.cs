using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public sealed class GameHubTests
{
    [Test]
    public async Task NegotiationWithoutSessionStorageFailsClosed()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Mock-Player", "host");
        using var response = await client.PostAsync("/hubs/game/negotiate?negotiateVersion=1", null);
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
    }
}
