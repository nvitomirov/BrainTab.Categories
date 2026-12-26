using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [Test, NonParallelizable]
    public async Task CorrelationSeparatesCommittedCommandsFromReplaysAndConflicts()
    {
        var counts = new System.Collections.Concurrent.ConcurrentQueue<(string Name, long Count, int Dimensions)>();
        using var listener = new System.Diagnostics.Metrics.MeterListener();
        listener.InstrumentPublished = (instrument, current) =>
        {
            if (instrument.Meter.Name == "BrainTab.Categories.Game" &&
                instrument.Name is "game_games_started_total" or "game_rooms_created_total")
                current.EnableMeasurementEvents(instrument);
        };
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
            counts.Enqueue((instrument.Name, value, tags.Length)));
        listener.Start();
        var original = Console.Out;
        using var output = new StringWriter();
        var id = Guid.NewGuid();
        Guid roomId;
        Guid roundId;
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            using var app = CreateApp(new TestClock(StartedAt));
            using var profile = CreateClient(app);
            var (_, cookie) = await CreateProfileAsync(profile, "Ana");
            using var host = CreateClient(app, cookie);
            var room = await CreateRoomAsync(host, new { commandId = id });
            roomId = room.GetProperty("roomId").GetGuid();
            await CreateRoomAsync(host, new { commandId = id });
            using var conflict = await host.PostAsJsonAsync("/api/rooms", new
            {
                commandId = id, configuration = new { playerCapacity = 3, roundDurationSeconds = 45 }
            });
            Assert.That(conflict.StatusCode, Is.EqualTo(HttpStatusCode.Conflict));
            using var guest = CreateClient(app, (await CreateProfileAsync(profile, "Guest")).Token);
            using var leave = await host.PostAsJsonAsync($"/api/rooms/{room.GetProperty("roomCode").GetString()}/leave",
                new { commandId = Guid.NewGuid() });
            leave.EnsureSuccessStatusCode();
            var game = await StartForAnswersAsync(host, guest);
            roundId = game.RoundId;
            var edit = new { commandId = Guid.NewGuid(), answer = "Paris" };
            using var save = await guest.PutAsJsonAsync(game.Answers + "/city", edit);
            save.EnsureSuccessStatusCode();
            using var replay = await guest.PutAsJsonAsync(game.Answers + "/city", edit);
            replay.EnsureSuccessStatusCode();
            using var submit = await host.PostAsJsonAsync($"{game.Room}/rounds/{roundId}/submit",
                new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }
        finally { Console.SetOut(original); }

        Assert.That(counts.Where(item => item.Name == "game_games_started_total").Sum(item => item.Count), Is.EqualTo(1));
        Assert.That(counts.Where(item => item.Name == "game_rooms_created_total").Sum(item => item.Count),
            Is.EqualTo(2), "A replay and a conflict must not create rooms");
        Assert.That(counts.All(item => item.Dimensions == 0), Is.True);
        Assert.That(output.ToString(), Does.Not.Contain("Paris"));
        var all = output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line))
            .ToArray();
        JsonElement[] Named(string name) => all.Where(e => e.GetProperty("eventName").GetString() == name).ToArray();
        Assert.That(Named("GameStarted").Single().GetProperty("roundId").GetGuid(), Is.EqualTo(roundId));
        Assert.That(Named("CommandCommitted").Count(e => e.GetProperty("commandId").GetGuid() == id), Is.EqualTo(1));
        Assert.That(Named("CommandReplayed").Count(e => e.GetProperty("commandId").GetGuid() == id), Is.EqualTo(1));
        all = all.Where(e => e.GetProperty("eventName").GetString() == "HttpRequestCompleted").ToArray();
        var events = all.Where(e => e.TryGetProperty("commandId", out var command) && command.GetGuid() == id).ToArray();
        Assert.That(events, Has.Length.EqualTo(3));
        Assert.That(events.All(e => e.GetProperty("commandId").GetGuid() == id));
        Assert.That(events.Select(e => e.GetProperty("commandOutcome").GetString()),
            Is.EqualTo(new[] { "Executed", "Replayed", "Rejected" }));
        Assert.That(events.Take(2).All(e => e.GetProperty("roomId").GetGuid() == roomId));
        Assert.That(events.Last().TryGetProperty("roomId", out _), Is.False);
        var gameEvents = all.Where(e => e.TryGetProperty("commandName", out var name)
            && name.GetString() is "StartGame" or "SubmitAnswers").ToArray();
        Assert.That(gameEvents, Has.Length.EqualTo(2));
        Assert.That(gameEvents.All(e => e.GetProperty("roundId").GetGuid() == roundId));
        Assert.That(gameEvents.Select(e => e.GetProperty("roomId").GetGuid()).Distinct().Count(), Is.EqualTo(1));
        var edits = all.Where(e => e.TryGetProperty("commandName", out var name)
            && name.GetString() == "SaveAnswer").ToArray();
        Assert.That(edits.Select(e => e.GetProperty("commandOutcome").GetString()),
            Is.EqualTo(new[] { "Executed", "Replayed" }));
        Assert.That(edits.All(e => e.GetProperty("roundId").GetGuid() == roundId));
    }
}
