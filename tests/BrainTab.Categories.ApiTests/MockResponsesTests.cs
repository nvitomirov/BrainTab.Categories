using System.Text.Json;
using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Api.Mocks;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public sealed class MockResponsesTests
{
    [Test]
    public void LobbyContainsDefaultColumnsAndNoRound()
    {
        var room = JsonSerializer.SerializeToElement(MockResponses.Room("geog42", GamePhase.Lobby, "host"), JsonSerializerOptions.Web);

        Assert.Multiple(() =>
        {
            Assert.That(room.GetProperty("roomCode").GetString(), Is.EqualTo("GEOG42"));
            Assert.That(room.GetProperty("configuration").GetProperty("columns").GetArrayLength(), Is.EqualTo(7));
            Assert.That(room.GetProperty("round").ValueKind, Is.EqualTo(JsonValueKind.Null));
        });
    }

    [TestCase("host", "Atina")]
    [TestCase("marko", "Atina")]
    [TestCase("iva", "Amsterdam")]
    public void EntryOnlyContainsSelectedPlayersAnswers(string player, string expectedAnswer)
    {
        var room = JsonSerializer.SerializeToElement(MockResponses.Room("GEOG42", GamePhase.Answering, player), JsonSerializerOptions.Web);
        var round = room.GetProperty("round");
        var answers = round.GetProperty("myAnswers");

        Assert.Multiple(() =>
        {
            Assert.That(answers.GetArrayLength(), Is.EqualTo(1));
            Assert.That(answers[0].GetProperty("answer").GetString(), Is.EqualTo(expectedAnswer));
            Assert.That(round.GetProperty("review").ValueKind, Is.EqualTo(JsonValueKind.Null));
            Assert.That(round.GetProperty("results").ValueKind, Is.EqualTo(JsonValueKind.Null));
        });
    }

    [Test]
    public void SampleRoomReviewShowsAllAnswersButDisablesVotingOnOwn()
    {
        var room = JsonSerializer.SerializeToElement(MockResponses.Room("GEOG42", GamePhase.Reviewing, "marko"), JsonSerializerOptions.Web);
        var review = room.GetProperty("round").GetProperty("review");
        var answers = review.GetProperty("answers");

        Assert.Multiple(() =>
        {
            Assert.That(answers.GetArrayLength(), Is.EqualTo(3));
            Assert.That(answers[1].GetProperty("canVote").GetBoolean(), Is.False);
            Assert.That(answers[0].GetProperty("canVote").GetBoolean(), Is.True);
        });
    }

    [Test]
    public void ResultsContainConsistentTotalsAndAllScoringOutcomes()
    {
        var results = JsonSerializer.SerializeToElement(MockResponses.Results("GEOG42", MockResponses.RoundId), JsonSerializerOptions.Web);
        var players = results.GetProperty("players").EnumerateArray().ToArray();
        var points = players.SelectMany(player => player.GetProperty("cells").EnumerateArray())
            .Select(cell => cell.GetProperty("points").GetInt32()).Distinct().Order().ToArray();

        Assert.Multiple(() =>
        {
            Assert.That(points, Is.EqualTo(new[] { 0, 5, 10 }));
            Assert.That(players.Select(player => player.GetProperty("total").GetInt32()),
                Is.EqualTo(new[] { 30, 25, 5 }));
            foreach (var player in players)
            {
                var cells = player.GetProperty("cells").EnumerateArray().ToArray();
                Assert.That(cells.Length, Is.EqualTo(7));
                Assert.That(cells.Sum(cell => cell.GetProperty("points").GetInt32()),
                    Is.EqualTo(player.GetProperty("total").GetInt32()));
            }
        });
    }
}
