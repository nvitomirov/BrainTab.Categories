using System.Diagnostics.Metrics;
using System.Net.Http.Json;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [Test]
    [NonParallelizable]
    public async Task OneDesignatedReporterRebuildsRoomPhasesAcrossHostExitAndRestart()
    {
        await using var database = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await database.StartAsync();
        var connection = database.GetConnectionString();
        await using (var db = new CategoriesDbContext(
            new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connection).Options))
            await db.Database.MigrateAsync();

        using var listener = new MeterListener();
        var readings = new List<(string Key, long Count)>();
        listener.InstrumentPublished = (instrument, observer) =>
        {
            if (instrument.Meter.Name == "BrainTab.Categories.GameSnapshot")
                observer.EnableMeasurementEvents(instrument);
        };
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
        {
            Assert.That(tags.Length, Is.EqualTo(instrument.Name == "game_rooms_active" ? 1 : 0));
            var key = instrument.Name;
            foreach (var tag in tags)
            {
                Assert.That(tag.Key, Is.EqualTo("phase"));
                key += "." + tag.Value;
            }
            readings.Add((key, value));
        });
        listener.Start();
        bool IsSnapshot(long lobby, long answering, long players, long reviewing = 0, long results = 0)
        {
            readings.Clear();
            listener.RecordObservableInstruments();
            return readings.Count == 5 && readings.Contains(("game_rooms_active.lobby", lobby)) &&
                readings.Contains(("game_rooms_active.answering", answering)) &&
                readings.Contains(("game_rooms_active.reviewing", reviewing)) &&
                readings.Contains(("game_rooms_active.results", results)) &&
                readings.Contains(("game_players_connected", players));
        }
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var writer = new SessionApp(connection, clock);
        using var anon = CreateClient(writer);
        var token = (await CreateProfileAsync(anon, "Sample")).Token;
        using var owner = CreateClient(writer, token);
        using var guest = CreateClient(writer, (await CreateProfileAsync(anon, "Second")).Token);
        var room = await CreateRoomAsync(owner, new
        {
            commandId = Guid.NewGuid(),
            configuration = new
            {
                playerCapacity = 2, gameLanguage = "en", columns = new[] { new { id = "city", name = "City" } }
            }
        });
        var code = room.GetProperty("roomCode").GetString()!;
        await using var hub = GameConnection(writer, token);
        await hub.StartAsync();
        var tab = Guid.NewGuid();
        await hub.InvokeAsync("TakeOver", code, tab);
        owner.DefaultRequestHeaders.Add("X-Game-Tab", tab.ToString());
        Assert.That(IsSnapshot(1, 0, 1), Is.False, "an ordinary writer must not report the shared database");

        using var reporter = new SessionApp(connection, clock);
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> Report()
            => reporter.WithWebHostBuilder(builder =>
            {
                builder.UseSetting("Observability:GameSnapshotReporter", "true");
                builder.UseSetting("Observability:GameSnapshotIntervalSeconds", "1");
            });
        var url = "/api/rooms/" + code;
        using var standby = Report();
        using (var first = Report())
        {
            using var client = first.CreateClient();
            Assert.That(() => IsSnapshot(1, 0, 1), Is.True.After(7000, 100), "missing designated room snapshot");
            using var second = standby.CreateClient();
            // Observe both enabled hosts across two reporting intervals.
            await Task.Delay(TimeSpan.FromMilliseconds(2200));
            Assert.That(IsSnapshot(1, 0, 1), Is.True,
                $"two enabled reporters must yield one snapshot, observed {readings.Count} measurements");
            using var joined = await guest.PostAsJsonAsync(url + "/join", new { commandId = Guid.NewGuid() });
            joined.EnsureSuccessStatusCode();
            var start = new { commandId = Guid.NewGuid() };
            using var started = await owner.PostAsJsonAsync(url + "/start", start);
            started.EnsureSuccessStatusCode();
            using var replay = await owner.PostAsJsonAsync(url + "/start", start);
            replay.EnsureSuccessStatusCode();
            Assert.That(() => IsSnapshot(0, 1, 1), Is.True.After(7000, 100));
            using var left = await owner.PostAsJsonAsync(url + "/leave", new { commandId = Guid.NewGuid() });
            left.EnsureSuccessStatusCode();
            Assert.That(() => IsSnapshot(0, 1, 0), Is.True.After(7000, 100));
        }
        // The remaining reporter must take over without a process restart.
        Assert.That(() => IsSnapshot(0, 1, 0), Is.True.After(7000, 100));

        var view = await guest.GetFromJsonAsync<JsonElement>(url);
        var roundId = view.GetProperty("round").GetProperty("roundId").GetGuid();
        using var submitted = await guest.PostAsJsonAsync($"{url}/rounds/{roundId}/submit",
            new { commandId = Guid.NewGuid() });
        submitted.EnsureSuccessStatusCode();
        Assert.That(() => IsSnapshot(0, 0, 0, reviewing: 1), Is.True.After(7000, 100));
        clock.Now = clock.Now.AddSeconds(21);
        Assert.That(() => IsSnapshot(0, 0, 0, results: 1), Is.True.After(15000, 100));
        var results = await guest.GetFromJsonAsync<JsonElement>(url);
        Assert.That(results.GetProperty("phase").GetString(), Is.EqualTo("results"));
        using var restarted = Report();
        using var live = restarted.CreateClient();
        using var finish = await guest.PostAsJsonAsync(url + "/finish", new { commandId = Guid.NewGuid() });
        finish.EnsureSuccessStatusCode();
        Assert.That(() => IsSnapshot(0, 0, 0), Is.True.After(7000, 100));
    }
}
