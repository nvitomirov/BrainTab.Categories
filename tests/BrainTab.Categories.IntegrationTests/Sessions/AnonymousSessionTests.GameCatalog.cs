using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [TestCase(false)]
    [TestCase(true)]
    public async Task GameCatalog_ReplaysPreCatalogReceiptWithoutCreatingAnotherRoom(bool custom)
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var client = CreateClient(app);
        var (_, token) = await CreateProfileAsync(client, "Ana");
        using var host = CreateClient(app, token);
        var commandId = Guid.NewGuid();
        object command = custom
            ? new { commandId, configuration = new { columns = new[] { new { id = "custom-1", name = "Reka" } } } }
            : new { commandId };
        var room = await CreateRoomAsync(host, command);
        var columns = room.GetProperty("configuration").GetProperty("columns").EnumerateArray()
            .Select(c => new { Key = c.GetProperty("id").GetString(), Label = c.GetProperty("name").GetString() }).ToArray();
        var legacy = new { create = new { PlayerCapacity = 4, Columns = columns,
            RoundDuration = TimeSpan.FromSeconds(90), ReviewDurationPerCategory = TimeSpan.FromSeconds(15) } };
        var hash = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(legacy)));
        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlAsync($"""
            UPDATE room_command_receipts SET request_hash = {hash}, result = result - 'Alphabet'
            WHERE command_id = {commandId}
            """);
        var replay = await CreateRoomAsync(host, command);
        replay.GetProperty("roomId").GetGuid().Should().Be(room.GetProperty("roomId").GetGuid());
        replay.GetProperty("configuration").GetProperty("gameLanguage").GetString().Should().Be("sr-Latn");
        using var conflict = await host.PostAsJsonAsync("/api/rooms",
            new { commandId, configuration = new { gameLanguage = "en" } });
        conflict.StatusCode.Should().Be(HttpStatusCode.Conflict);
        if (custom)
        {
            using var changed = await host.PostAsJsonAsync("/api/rooms", new { commandId });
            changed.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }
    }

    [Test]
    public async Task GameCatalog_LongLocaleAndTrigraphPersistAcrossReads()
    {
        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO game_alphabets(locale, alphabet) VALUES ('hu-Latn-HU', ARRAY['Dzs']);
            INSERT INTO default_category_translations(category_id, locale, name)
                SELECT id, 'hu-Latn-HU', id FROM default_categories;
            """);
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Ana")).Token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Mila")).Token);
        var created = await CreateRoomAsync(host, new { commandId = Guid.NewGuid(),
            configuration = new { gameLanguage = "hu-Latn-HU" } });
        var code = created.GetProperty("roomCode").GetString()!;
        await JoinRoomAsync(guest, code, Guid.NewGuid());
        using var start = await host.PostAsJsonAsync($"/api/rooms/{code}/start", new { commandId = Guid.NewGuid() });
        start.EnsureSuccessStatusCode();
        var view = await guest.GetFromJsonAsync<JsonElement>($"/api/rooms/{code}");
        view.GetProperty("configuration").GetProperty("gameLanguage").GetString().Should().Be("hu-Latn-HU");
        view.GetProperty("round").GetProperty("letter").GetString().Should().Be("Dzs");
    }

    [Test]
    public async Task GameCatalog_ListsCompleteLanguagesAndRejectsInvalidConfigurations()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var client = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(client, "Ana")).Token);
        var catalog = await host.GetFromJsonAsync<JsonElement[]>("/api/game-languages");
        var sr = catalog!.Single(x => x.GetProperty("locale").GetString() == "sr-Latn");
        sr.GetProperty("alphabet").EnumerateArray().Select(x => x.GetString()).Should().Equal(
            "A B C Č Ć D Dž Đ E F G H I J K L Lj M N Nj O P R S Š T U V Z Ž".Split(' '));
        var en = catalog!.Single(x => x.GetProperty("locale").GetString() == "en");
        en.GetProperty("alphabet").EnumerateArray().Select(x => x.GetString()).Should().Equal(
            "A B C D E F G H I J K L M N O P Q R S T U V W X Y Z".Split(' '));
        en.GetProperty("columns").EnumerateArray().Select(x => x.GetProperty("id").GetString())
            .Should().Equal("city", "country", "mountain", "animal", "plant", "object", "name");

        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO game_alphabets(locale, alphabet) VALUES
                ('fr-FR', ARRAY['A']), ('es-ES', ARRAY['A','A']), ('it-IT', ARRAY[]::text[]),
                ('pt-PT', ARRAY[' ']), ('nl-NL', ARRAY['N']);
            INSERT INTO default_category_translations(category_id, locale, name)
                SELECT id, locale, CASE WHEN locale='nl-NL' AND id='city' THEN ' ' ELSE id END
                FROM default_categories CROSS JOIN game_alphabets
                WHERE locale IN ('es-ES','it-IT','pt-PT','nl-NL');
            """);
        var available = await host.GetFromJsonAsync<JsonElement[]>("/api/game-languages");
        foreach (var locale in new[] { "fr-FR", "es-ES", "it-IT", "pt-PT", "nl-NL", "unknown" })
        {
            available!.Should().NotContain(x => x.GetProperty("locale").GetString() == locale);
            using var invalidHost = CreateClient(app, (await CreateProfileAsync(client, $"Player-{locale}")).Token);
            using var response = await invalidHost.PostAsJsonAsync("/api/rooms", new
            {
                commandId = Guid.NewGuid(), configuration = new { gameLanguage = locale }
            });
            response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        }
    }

    [Test]
    public async Task GameCatalog_DataOnlyLanguageSurvivesEditsRestartReplayAndContinuation()
    {
        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO game_alphabets(locale, alphabet) VALUES ('de-DE', ARRAY['Ü','Ä']);
            INSERT INTO default_category_translations(category_id, locale, name) VALUES
                ('city','de-DE','Stadt'), ('country','de-DE','Land'), ('mountain','de-DE','Berg'),
                ('animal','de-DE','Tier'), ('plant','de-DE','Pflanze'), ('object','de-DE','Gegenstand'),
                ('name','de-DE','Name');
            """);
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var client = CreateClient(app);
        var hostToken = (await CreateProfileAsync(client, "Ana")).Token;
        var guestToken = (await CreateProfileAsync(client, "Iva")).Token;
        using var host = CreateClient(app, hostToken);
        var catalog = await host.GetFromJsonAsync<JsonElement[]>("/api/game-languages");
        var german = catalog!.Single(x => x.GetProperty("locale").GetString() == "de-DE");
        german.GetProperty("columns").EnumerateArray().Select(x => x.GetProperty("name").GetString())
            .Should().Equal("Stadt", "Land", "Berg", "Tier", "Pflanze", "Gegenstand", "Name");
        var command = new { commandId = Guid.NewGuid(), configuration = new { gameLanguage = "de-DE",
            columns = new[] { new { id = "city", name = "City" }, new { id = "custom-1", name = "Reka" } } } };
        var created = await CreateRoomAsync(host, command);
        var code = created.GetProperty("roomCode").GetString()!;
        var room = $"/api/rooms/{code}";
        var settings = created.GetProperty("configuration");
        settings.GetProperty("alphabet").EnumerateArray().Select(letter => letter.GetString()).Should().Equal("Ü", "Ä");
        settings.GetProperty("columns").EnumerateArray().Select(c => c.GetProperty("name").GetString())
            .Should().Equal("Stadt", "Reka");
        await db.Database.ExecuteSqlRawAsync("""
            UPDATE game_alphabets SET alphabet = ARRAY['Ö'] WHERE locale = 'de-DE';
            UPDATE default_category_translations SET name = 'Ort' WHERE locale = 'de-DE' AND category_id = 'city';
            """);
        using var another = CreateClient(app, (await CreateProfileAsync(client, "Lena")).Token);
        var newer = (await CreateRoomAsync(another, command)).GetProperty("configuration");
        newer.GetProperty("alphabet")[0].GetString().Should().Be("Ö");
        newer.GetProperty("columns")[0].GetProperty("name").GetString().Should().Be("Ort");
        using var restarted = CreateApp(clock);
        using var returning = CreateClient(restarted, hostToken);
        using var guest = CreateClient(restarted, guestToken);
        (await CreateRoomAsync(returning, command)).GetProperty("roomCode").GetString().Should().Be(code);
        var joined = await JoinRoomAsync(guest, code, Guid.NewGuid());
        joined.GetProperty("configuration").GetRawText().Should().Be(settings.GetRawText());
        using var start = await returning.PostAsJsonAsync(room + "/start", new { commandId = Guid.NewGuid() });
        start.EnsureSuccessStatusCode();
        var first = (await guest.GetFromJsonAsync<JsonElement>(room)).GetProperty("round");
        var firstLetter = first.GetProperty("letter").GetString();
        firstLetter.Should().BeOneOf("Ü", "Ä");
        var path = $"{room}/rounds/{first.GetProperty("roundId").GetGuid()}";
        foreach (var player in new[] { returning, guest })
        {
            using var submit = await player.PostAsJsonAsync(path + "/submit", new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while ((await guest.GetFromJsonAsync<JsonElement>(room, timeout.Token)).GetProperty("phase").GetString() != "results")
        {
            clock.Now = clock.Now.AddSeconds(4);
            await Task.Delay(250, timeout.Token);
        }
        foreach (var player in new[] { returning, guest })
        {
            using var next = await player.PostAsJsonAsync(path + "/continue", new { commandId = Guid.NewGuid() });
            next.EnsureSuccessStatusCode();
        }
        var second = await returning.GetFromJsonAsync<JsonElement>(room);
        second.GetProperty("configuration").GetRawText().Should().Be(settings.GetRawText());
        var secondRound = second.GetProperty("round");
        secondRound.GetProperty("number").GetInt32().Should().Be(2);
        secondRound.GetProperty("letter").GetString().Should().BeOneOf("Ü", "Ä").And.NotBe(firstLetter);
        var secondPath = $"{room}/rounds/{secondRound.GetProperty("roundId").GetGuid()}";
        foreach (var player in new[] { returning, guest })
        {
            using var submit = await player.PostAsJsonAsync(secondPath + "/submit", new { commandId = Guid.NewGuid() });
            submit.EnsureSuccessStatusCode();
        }
        using var secondTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while ((await guest.GetFromJsonAsync<JsonElement>(room, secondTimeout.Token)).GetProperty("phase").GetString() != "results")
        {
            clock.Now = clock.Now.AddSeconds(4);
            await Task.Delay(250, secondTimeout.Token);
        }
        foreach (var player in new[] { returning, guest })
        {
            using var next = await player.PostAsJsonAsync(secondPath + "/continue", new { commandId = Guid.NewGuid() });
            next.EnsureSuccessStatusCode();
        }
        var finished = await returning.GetFromJsonAsync<JsonElement>(room);
        finished.GetProperty("configuration").GetRawText().Should().Be(settings.GetRawText());
        finished.GetProperty("phase").GetString().Should().Be("finished");
        finished.GetProperty("round").ValueKind.Should().Be(JsonValueKind.Null);
    }
}
