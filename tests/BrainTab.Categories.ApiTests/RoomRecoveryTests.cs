using System.Text.Json;
using BrainTab.Categories.Api.Realtime;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public class RoomRecoveryTests
{
    [Test]
    public void DefaultAndHostedSettingsReserveFiveMinutes()
    {
        using var app = new WebApplicationFactory<Program>();
        var configuration = app.Services.GetRequiredService<IConfiguration>();
        var settings = configuration.GetRequiredSection("RoomLifecycle").Get<LifecycleSettings>()!;
        Assert.Multiple(() =>
        {
            Assert.That(settings.ReconnectGracePeriodSeconds, Is.EqualTo(300));
            Assert.That(new LifecycleSettings().ReconnectGracePeriodSeconds, Is.EqualTo(300));
        });
    }

    [TestCase(299, true)]
    [TestCase(300, false)]
    [TestCase(301, false)]
    public void ReturnDeadlineIsExclusive(int elapsedSeconds, bool allowed)
    {
        var now = DateTimeOffset.UnixEpoch;
        var room = TestGame.CreateRoom(Guid.NewGuid(), "ABC123");
        var member = room.Members.Single();
        var grace = TimeSpan.FromSeconds(new LifecycleSettings().ReconnectGracePeriodSeconds);
        member.Disconnect(now, grace);
        member.Disconnect(now.AddSeconds(20), grace);
        if (allowed)
        {
            member.Reconnect(now.AddSeconds(elapsedSeconds));
            Assert.That(member.Status, Is.EqualTo(RoomMemberStatus.Connected));
            Assert.That(member.Id, Is.EqualTo(room.HostMemberId));
            Assert.That(member.ReconnectDeadline, Is.Null);
        }
        else
        {
            Assert.Throws<InvalidOperationException>(() => member.Reconnect(now.AddSeconds(elapsedSeconds)));
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public async Task ExpiryBetweenReadAndSubscriptionStopsTabRetries(bool takeover)
    {
        var participant = Guid.NewGuid();
        var tab = Guid.NewGuid();
        var lifecycle = new Mock<IRoomLifecycle>();
        lifecycle.Setup(x => x.ConnectAsync(participant, "ABC123", "connection", tab, takeover, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Membership required."));
        var caller = new Mock<HubCallerContext>();
        caller.SetupGet(x => x.UserIdentifier).Returns(participant.ToString());
        caller.SetupGet(x => x.ConnectionId).Returns("connection");
        using var hub = new GameHub(lifecycle.Object, new LifecycleSettings()) { Context = caller.Object };
        var response = takeover ? await hub.TakeOver("ABC123", tab) : await hub.Resume("ABC123", tab);
        var result = JsonSerializer.SerializeToElement(response);
        Assert.That(result.GetProperty("subscribed").GetBoolean(), Is.False);
        Assert.That(result.GetProperty("unavailable").GetBoolean(), Is.True);
    }
}
