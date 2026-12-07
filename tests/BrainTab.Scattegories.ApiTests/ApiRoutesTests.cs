using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using NUnit.Framework;

namespace BrainTab.Scattegories.ApiTests;

public sealed class ApiRoutesTests
{
    [Test]
    public async Task EveryDocumentedHttpRouteReturnsMockJson()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        var routes = new (HttpMethod Method, string Path, object? Body)[]
        {
            (HttpMethod.Get, "/api/health", null),
            (HttpMethod.Get, "/api/profile", null),
            (HttpMethod.Post, "/api/profile", new { nickname = "Ana", avatar = "fox" }),
            (HttpMethod.Post, "/api/session/renew", new { }),
            (HttpMethod.Post, "/api/rooms", new { commandId = "create-1" }),
            (HttpMethod.Post, "/api/rooms/GEOG42/join", new { }),
            (HttpMethod.Get, "/api/rooms/GEOG42", null),
            (HttpMethod.Get, "/api/rooms/GEOG42/resync?phase=entry", null),
            (HttpMethod.Post, "/api/rooms/GEOG42/start", new { commandId = "start-1" }),
            (HttpMethod.Put, "/api/rooms/GEOG42/rounds/round-001/answers/city", new { commandId = "save-1", answer = "Atina" }),
            (HttpMethod.Get, "/api/rooms/GEOG42/rounds/round-001/reviews/current", null),
            (HttpMethod.Post, "/api/rooms/GEOG42/rounds/round-001/reviews/answer-marko-city/votes", new { commandId = "vote-1", accepted = true }),
            (HttpMethod.Get, "/api/rooms/GEOG42/rounds/round-001/results", null),
            (HttpMethod.Post, "/api/rooms/GEOG42/rounds/round-001/continue", new { commandId = "continue-1" }),
            (HttpMethod.Post, "/api/rooms/GEOG42/leave", new { commandId = "leave-1" })
        };

        foreach (var (method, path, body) in routes)
        {
            using var request = new HttpRequestMessage(method, path);
            if (body is not null) request.Content = JsonContent.Create(body);
            using var response = await client.SendAsync(request);

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK), path);
                Assert.That(response.Headers.GetValues("X-Mock-Api").Single(), Is.EqualTo("true"), path);
                Assert.That(response.Content.Headers.ContentType?.MediaType, Is.EqualTo("application/json"), path);
            });
        }
    }

    [Test]
    public async Task EntrySnapshotDoesNotExposeOtherPlayersAnswerText()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Mock-Player", "marko");

        var entry = await client.GetFromJsonAsync<JsonElement>("/api/rooms/GEOG42?phase=entry");
        var review = await client.GetFromJsonAsync<JsonElement>("/api/rooms/GEOG42?phase=review");

        Assert.Multiple(() =>
        {
            Assert.That(entry.GetProperty("round").GetProperty("myAnswers")[0].GetProperty("answer").GetString(),
                Is.EqualTo("Atina"));
            Assert.That(entry.GetRawText(), Does.Not.Contain("Amsterdam"));
            Assert.That(review.GetRawText(), Does.Contain("Amsterdam"));
        });
    }

    [Test]
    public async Task UnknownPhaseReturnsValidationError()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();

        using var response = await client.GetAsync("/api/rooms/GEOG42?phase=unknown");

        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
    }

    [Test]
    public async Task SwaggerPublishesOpenApiDocumentAndUi()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();

        using var documentResponse = await client.GetAsync("/swagger/v1/swagger.json");
        using var document = JsonDocument.Parse(await documentResponse.Content.ReadAsStringAsync());
        using var uiResponse = await client.GetAsync("/swagger/index.html");
        var ui = await uiResponse.Content.ReadAsStringAsync();
        var operations = document.RootElement.GetProperty("paths").EnumerateObject()
            .SelectMany(path => path.Value.EnumerateObject()
                .Where(operation => operation.Name is "get" or "post" or "put" or "patch" or "delete")
                .Select(operation => (Path: path.Name, Method: operation.Name, Value: operation.Value)))
            .ToArray();

        Assert.Multiple(() =>
        {
            Assert.That(documentResponse.StatusCode, Is.EqualTo(HttpStatusCode.OK));
            Assert.That(document.RootElement.GetProperty("openapi").GetString(), Does.StartWith("3."));
            Assert.That(document.RootElement.GetProperty("paths").GetProperty("/api/rooms").TryGetProperty("post", out _), Is.True);
            Assert.That(document.RootElement.GetProperty("paths").GetProperty("/api/rooms/{code}/rounds/{roundId}/answers/{columnId}").TryGetProperty("put", out _), Is.True);
            Assert.That(operations.Length, Is.EqualTo(15));
            foreach (var operation in operations)
            {
                Assert.That(operation.Value.GetProperty("summary").GetString(), Is.Not.Empty,
                    $"{operation.Method.ToUpperInvariant()} {operation.Path} summary");
                Assert.That(operation.Value.GetProperty("description").GetString(), Is.Not.Empty,
                    $"{operation.Method.ToUpperInvariant()} {operation.Path} description");
                Assert.That(operation.Value.GetProperty("description").GetString(),
                    Does.Not.Match("(?i)\\b(mock|sample|fixture)\\b"),
                    $"{operation.Method.ToUpperInvariant()} {operation.Path} description should describe the API contract");
            }
            Assert.That(uiResponse.StatusCode, Is.EqualTo(HttpStatusCode.OK));
            Assert.That(ui, Does.Contain("Swagger UI"));
        });
    }

    [Test]
    public async Task ProfilesAndMembersUseAvatarImageKeys()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();

        var profile = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        var room = await client.GetFromJsonAsync<JsonElement>("/api/rooms/GEOG42");
        using var createdResponse = await client.PostAsJsonAsync("/api/profile", new { nickname = "Ana", avatar = "fox" });
        var created = await createdResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Multiple(() =>
        {
            Assert.That(profile.GetProperty("avatar").GetString(), Is.EqualTo("fox"));
            Assert.That(created.GetProperty("avatar").GetString(), Is.EqualTo("fox"));
            Assert.That(room.GetProperty("members").EnumerateArray()
                .Select(member => member.GetProperty("avatar").GetString()),
                Is.EqualTo(new[] { "fox", "bear", "owl" }));
        });
    }
}
