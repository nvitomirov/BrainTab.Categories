using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public sealed class ApiRoutesTests
{
    [TestCase("lobby")]
    [TestCase("answering")]
    [TestCase("reviewing")]
    [TestCase("results")]
    public async Task ResyncUsesCanonicalGamePhases(string phase)
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        var snapshot = await client.GetFromJsonAsync<JsonElement>($"/api/rooms/GEOG42/resync?phase={phase}");
        Assert.That(snapshot.GetProperty("phase").GetString(), Is.EqualTo(phase));
    }

    [TestCase("/api/rooms")]
    [TestCase("/api/rooms/GEOG42/join")]
    [TestCase("/api/rooms/GEOG42/start")]
    [TestCase("/api/rooms/GEOG42/rounds/round-001/continue")]
    [TestCase("/api/rooms/GEOG42/leave")]
    [TestCase("/api/rooms/GEOG42/rounds/11111111-1111-1111-1111-111111111111/reviews/22222222-2222-2222-2222-222222222222/votes")]
    [TestCase("/api/rooms/GEOG42/rounds/11111111-1111-1111-1111-111111111111/answers/city")]
    public async Task MissingCommandIdIsRejected(string path)
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        var body = new { answer = "Atina", accepted = true, columnId = "city" };
        using var response = path.Contains("/answers/")
            ? await client.PutAsJsonAsync(path, body)
            : await client.PostAsJsonAsync(path, body);
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
    }

    [TestCase("not-a-guid")]
    [TestCase("00000000-0000-0000-0000-000000000000")]
    public async Task RejectsInvalidCommandIds(string commandId)
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        using var response = await client.PostAsJsonAsync("/api/rooms/GEOG42/leave", new { commandId });
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
    }

    [TestCase("POST", "/api/rooms")]
    [TestCase("POST", "/api/rooms/GEOG42/join")]
    [TestCase("POST", "/api/rooms/GEOG42/start")]
    [TestCase("PUT", "/api/rooms/GEOG42/rounds/11111111-1111-1111-1111-111111111111/answers/city")]
    [TestCase("POST", "/api/rooms/GEOG42/rounds/11111111-1111-1111-1111-111111111111/submit")]
    [TestCase("GET", "/api/rooms/GEOG42")]
    public async Task RoomRoutesRequirePostgreSql(string method, string path)
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), path);
        if (method != "GET")
            request.Content = JsonContent.Create(new { commandId = Guid.NewGuid(), answer = "Test" });
        using var response = await client.SendAsync(request);
        Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
    }

    [TestCase("host", "player-ana")]
    [TestCase("marko", "player-marko")]
    [TestCase("iva", "player-iva")]
    public async Task ContinueExcludesTheReadyPlayer(string player, string playerId)
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Mock-Player", player);
        using var response = await client.PostAsJsonAsync("/api/rooms/GEOG42/rounds/round-001/continue", new { commandId = Guid.NewGuid() });
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.That(result.GetProperty("playerId").GetString(), Is.EqualTo(playerId));
        Assert.That(result.GetProperty("ready").GetBoolean(), Is.True);
        Assert.That(result.GetProperty("waitingFor").EnumerateArray().Select(id => id.GetString()),
            Is.EqualTo(player == "iva" ? Array.Empty<string>() : ["player-iva"]));
    }

    [Test]
    public async Task RoundDeadlinesAgreeAcrossEntryReviewAndResync()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        const string room = "/api/rooms/GEOG42/resync";
        var entry = (await client.GetFromJsonAsync<JsonElement>($"{room}?phase=answering")).GetProperty("round");
        var review = (await client.GetFromJsonAsync<JsonElement>($"{room}?phase=reviewing")).GetProperty("round");
        var resync = (await client.GetFromJsonAsync<JsonElement>($"{room}?phase=reviewing")).GetProperty("round");
        var startedAt = entry.GetProperty("startedAt").GetDateTimeOffset();
        var endsAt = entry.GetProperty("endsAt").GetDateTimeOffset();
        Assert.That(endsAt - startedAt, Is.EqualTo(TimeSpan.FromSeconds(90)));
        foreach (var snapshot in new[] { review, resync })
        {
            Assert.That(snapshot.GetProperty("startedAt").GetDateTimeOffset(), Is.EqualTo(startedAt));
            Assert.That(snapshot.GetProperty("endsAt").GetDateTimeOffset(), Is.EqualTo(endsAt));
            Assert.That(snapshot.GetProperty("reviewEndsAt").GetDateTimeOffset(), Is.EqualTo(endsAt.AddSeconds(15)));
            Assert.That(snapshot.GetProperty("review").GetProperty("endsAt").GetDateTimeOffset(), Is.EqualTo(endsAt.AddSeconds(15)));
        }
    }

    [TestCase("/api/rooms/{code}")]
    [TestCase("/api/rooms/{code}/resync")]
    public async Task OpenApiDescribesTheRoomSnapshot(string path)
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        var document = await client.GetFromJsonAsync<JsonElement>("/swagger/v1/swagger.json");
        var response = document.GetProperty("paths").GetProperty(path).GetProperty("get")
            .GetProperty("responses").GetProperty("200");
        var schema = response.GetProperty("content").GetProperty("application/json").GetProperty("schema");
        Assert.That(schema.GetProperty("$ref").GetString(), Is.EqualTo("#/components/schemas/RoomSnapshot"));
        var properties = document.GetProperty("components").GetProperty("schemas")
            .GetProperty("RoomSnapshot").GetProperty("properties");
        Assert.That(properties.GetProperty("stateVersion").GetProperty("format").GetString(), Is.EqualTo("int32"));
        Assert.That(properties.TryGetProperty("members", out _), Is.True);
        Assert.That(properties.TryGetProperty("round", out _), Is.True);
    }

    [Test]
    public async Task SampleRoutesReturnJsonWithoutTheMockHeader()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        var routes = new (HttpMethod Method, string Path, object? Body)[]
        {
            (HttpMethod.Get, "/api/health", null),
            (HttpMethod.Get, "/api/rooms/GEOG42/resync?phase=answering", null),
            (HttpMethod.Get, "/api/rooms/GEOG42/rounds/round-001/results", null),
            (HttpMethod.Post, "/api/rooms/GEOG42/rounds/round-001/continue", new { commandId = Guid.NewGuid() }),
            (HttpMethod.Post, "/api/rooms/GEOG42/leave", new { commandId = Guid.NewGuid() })
        };

        foreach (var (method, path, body) in routes)
        {
            using var request = new HttpRequestMessage(method, path);
            if (body is not null) request.Content = JsonContent.Create(body);
            using var response = await client.SendAsync(request);

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK), path);
                Assert.That(response.Headers.Contains("X-Mock-Api"), Is.False, path);
                Assert.That(response.Content.Headers.ContentType?.MediaType, Is.EqualTo("application/json"), path);
            });
        }
    }

    [Test]
    public async Task ReviewRoutesRejectSampleIdsInsteadOfReturningMockData()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        const string reviewPath = "/api/rooms/GEOG42/rounds/round-001/reviews";
        using var review = await client.GetAsync($"{reviewPath}/current");
        using var vote = await client.PostAsJsonAsync($"{reviewPath}/answer-marko-city/votes",
            new { commandId = Guid.NewGuid(), accepted = true, columnId = "city" });

        Assert.That(review.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
        Assert.That(vote.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
    }

    [Test]
    public async Task EntrySnapshotDoesNotExposeOtherPlayersAnswerText()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Mock-Player", "marko");

        var entry = await client.GetFromJsonAsync<JsonElement>("/api/rooms/GEOG42/resync?phase=answering");
        var review = await client.GetFromJsonAsync<JsonElement>("/api/rooms/GEOG42/resync?phase=reviewing");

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

        using var response = await client.GetAsync("/api/rooms/GEOG42/resync?phase=unknown");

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
            Assert.That(operations, Has.Length.EqualTo(16));
            Assert.That(operations.Any(op => op.Path == "/api/rooms/{code}/rounds/{roundId}/submit"
                && op.Method == "post"), Is.True);
            var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");
            foreach (var name in new[] { "CreateRoomRequest", "CommandRequest", "SaveAnswerRequest", "VoteRequest" })
            {
                var schema = schemas.GetProperty(name);
                Assert.That(schema.GetProperty("required").EnumerateArray().Select(p => p.GetString()), Does.Contain("commandId"));
                Assert.That(schema.GetProperty("properties").GetProperty("commandId").GetProperty("format").GetString(),
                    Is.EqualTo("uuid"));
            }
            Assert.That(schemas.GetProperty("GamePhase").GetProperty("enum").EnumerateArray().Select(v => v.GetString()),
                Is.EqualTo(new[] { "lobby", "answering", "reviewing", "results", "finished" }));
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
    public async Task SampleRoomMembersUseAvatarImageKeys()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();

        var room = await client.GetFromJsonAsync<JsonElement>("/api/rooms/GEOG42/resync");
        Assert.That(room.GetProperty("members").EnumerateArray()
            .Select(member => member.GetProperty("avatar").GetString()),
            Is.EqualTo(new[] { "fox", "bear", "owl" }));
    }

    [Test]
    public async Task SessionRoutesDoNotReturnProfilesWithoutPostgreSql()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        using var profile = await client.GetAsync("/api/profile");
        using var created = await client.PostAsJsonAsync("/api/profile", new { nickname = "Ana" });
        using var renewed = await client.PostAsync("/api/session/renew", null);

        Assert.Multiple(() =>
        {
            Assert.That(profile.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
            Assert.That(created.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
            Assert.That(renewed.StatusCode, Is.EqualTo(HttpStatusCode.ServiceUnavailable));
        });
    }
}
