using System.Net.Http.Json;
using System.Text.Json;
using System.Threading.Channels;
using BrainTab.Categories.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [TestCase(true)]
    [TestCase(false)]
    public async Task RoundNotifications_OnlyReachSubscribersAndNeverContainDrafts(bool everyoneSubmits)
    {
        var clock = new TestClock(DateTimeOffset.UtcNow);
        using var app = CreateApp(clock);
        using var anonymous = CreateClient(app);
        var (_, token) = await CreateProfileAsync(anonymous, "Host");
        using var host = CreateClient(app, token);
        using var guest = CreateClient(app, (await CreateProfileAsync(anonymous, "Guest")).Token);
        var game = await StartForAnswersAsync(host, guest);
        var otherToken = (await CreateProfileAsync(anonymous, "Other")).Token;
        using var otherHost = CreateClient(app, otherToken);
        var other = await CreateRoomAsync(otherHost, new { commandId = Guid.NewGuid() });
        await using var live = GameConnection(app, token);
        await using var isolated = GameConnection(app, otherToken);
        var submitted = Channel.CreateUnbounded<JsonElement>();
        var reviewing = Channel.CreateUnbounded<JsonElement>();
        var leaked = Channel.CreateUnbounded<JsonElement>();
        live.On<JsonElement>("AnswersSubmitted", item => submitted.Writer.TryWrite(item));
        live.On<JsonElement>("RoundReviewStarted", item => reviewing.Writer.TryWrite(item));
        isolated.On<JsonElement>("AnswersSubmitted", item => leaked.Writer.TryWrite(item));
        isolated.On<JsonElement>("RoundReviewStarted", item => leaked.Writer.TryWrite(item));
        await live.StartAsync();
        await isolated.StartAsync();
        await live.InvokeAsync("Subscribe", game.Code);
        await isolated.InvokeAsync("Subscribe", other.GetProperty("roomCode").GetString());
        var path = $"{game.Room}/rounds/{game.RoundId}/submit";
        using var edit = await guest.PutAsJsonAsync(game.Answers + "/city", new { commandId = Guid.NewGuid(), answer = "Private" });
        edit.EnsureSuccessStatusCode();
        var body = new { commandId = Guid.NewGuid() };
        using var first = await guest.PostAsJsonAsync(path, body);
        first.EnsureSuccessStatusCode();
        using var replay = await guest.PostAsJsonAsync(path, body);
        replay.EnsureSuccessStatusCode();
        await using var db = new CategoriesDbContext(_options);
        (await db.Database.SqlQuery<int>($"""
            SELECT count(*)::int AS "Value" FROM outbox_messages
            WHERE event_type = 'AnswersSubmitted' AND payload->>'roundId' = {game.RoundId.ToString()}
            """).SingleAsync()).Should().Be(1);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(18));
        var notice = await submitted.Reader.ReadAsync(timeout.Token);
        notice.GetProperty("eventId").GetGuid().Should().NotBeEmpty();
        notice.GetProperty("memberId").GetGuid().Should().Be(game.GuestId);
        notice.GetProperty("roundId").GetGuid().Should().Be(game.RoundId);
        notice.GetProperty("roomVersion").GetInt32().Should().Be(4);
        notice.GetRawText().Should().NotContain("Private");
        if (everyoneSubmits)
        {
            using var last = await host.PostAsJsonAsync(path, new { commandId = Guid.NewGuid() });
            last.EnsureSuccessStatusCode();
            (await submitted.Reader.ReadAsync(timeout.Token)).GetProperty("roomVersion").GetInt32().Should().Be(5);
        }
        else
        {
            clock.Now = clock.Now.AddSeconds(91);
        }

        var review = await reviewing.Reader.ReadAsync(timeout.Token);
        review.GetProperty("roomId").GetGuid().Should().Be(notice.GetProperty("roomId").GetGuid());
        review.GetProperty("roundId").GetGuid().Should().Be(game.RoundId);
        review.GetProperty("roomVersion").GetInt32().Should().Be(5);
        review.GetProperty("columnId").GetString().Should().Be("city");
        review.GetProperty("reviewEndsAt").GetDateTimeOffset().Should().BeCloseTo(clock.Now.AddSeconds(15), TimeSpan.FromMilliseconds(1));
        review.GetRawText().Should().NotContain("Private");
        leaked.Reader.TryRead(out _).Should().BeFalse();
    }
}
