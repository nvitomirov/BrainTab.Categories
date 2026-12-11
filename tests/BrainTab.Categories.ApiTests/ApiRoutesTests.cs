using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public sealed class ApiRoutesTests
{
    [Test]
    public async Task TwoPlayerLobbyContainsOnlyTwoMembersIncludingTheHost()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        using var response = await client.PostAsJsonAsync("/api/rooms", new { configuration = new { playerCapacity = 2 } });
        var room = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("snapshot");

        Assert.That(room.GetProperty("configuration").GetProperty("playerCapacity").GetInt32(), Is.EqualTo(2));
        var members = room.GetProperty("members").EnumerateArray().ToArray();
        Assert.That(members, Has.Length.EqualTo(2));
        Assert.That(members.Any(member => member.GetProperty("isHost").GetBoolean()), Is.True);
    }

    [TestCase("host", "player-ana")]
    [TestCase("marko", "player-marko")]
    [TestCase("iva", "player-iva")]
    public async Task ContinueExcludesTheReadyPlayer(string player, string playerId)
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Mock-Player", player);
        using var response = await client.PostAsJsonAsync("/api/rooms/GEOG42/rounds/round-001/continue", new { });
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
        const string room = "/api/rooms/GEOG42";
        var entry = (await client.GetFromJsonAsync<JsonElement>($"{room}?phase=entry")).GetProperty("round");
        var review = (await client.GetFromJsonAsync<JsonElement>($"{room}?phase=review")).GetProperty("round");
        var resync = (await client.GetFromJsonAsync<JsonElement>($"{room}/resync?phase=review")).GetProperty("round");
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
            (HttpMethod.Post, "/api/rooms", new { commandId = "create-1" }),
            (HttpMethod.Post, "/api/rooms/GEOG42/join", new { }),
            (HttpMethod.Get, "/api/rooms/GEOG42", null),
            (HttpMethod.Get, "/api/rooms/GEOG42/resync?phase=entry", null),
            (HttpMethod.Post, "/api/rooms/GEOG42/start", new { commandId = "start-1" }),
            (HttpMethod.Put, "/api/rooms/GEOG42/rounds/round-001/answers/city", new { commandId = "save-1", answer = "Atina" }),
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
            new { accepted = true, columnId = "city" });

        Assert.That(review.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
        Assert.That(vote.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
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
    public async Task SampleRoomMembersUseAvatarImageKeys()
    {
        using var app = new WebApplicationFactory<Program>();
        using var client = app.CreateClient();

        var room = await client.GetFromJsonAsync<JsonElement>("/api/rooms/GEOG42");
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
