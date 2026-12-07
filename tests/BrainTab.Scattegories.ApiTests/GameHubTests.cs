using System.Text.Json;
using BrainTab.Scattegories.Api;
using Microsoft.AspNetCore.SignalR;
using Moq;
using NUnit.Framework;

namespace BrainTab.Scattegories.ApiTests;

public sealed class GameHubTests
{
    [Test]
    public async Task SubscribeAndUnsubscribeUseTheSameRoomGroupForTheConnection()
    {
        var context = new Mock<HubCallerContext>();
        context.SetupGet(c => c.ConnectionId).Returns("connection-1");
        var groups = new Mock<IGroupManager>();
        using var hub = new GameHub { Context = context.Object, Groups = groups.Object };

        var acknowledgement = JsonSerializer.SerializeToElement(await hub.Subscribe("geog42"));
        groups.Verify(g => g.AddToGroupAsync("connection-1", "GEOG42", default), Times.Once);
        Assert.That(acknowledgement.GetProperty("roomCode").GetString(), Is.EqualTo("GEOG42"));
        Assert.That(acknowledgement.GetProperty("subscribed").GetBoolean(), Is.True);

        await hub.Unsubscribe("Geog42");
        groups.Verify(g => g.RemoveFromGroupAsync("connection-1", "GEOG42", default), Times.Once);
    }
}
