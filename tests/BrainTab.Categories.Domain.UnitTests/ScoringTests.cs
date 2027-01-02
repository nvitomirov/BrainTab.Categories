using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Scoring;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Domain.UnitTests;

public class ScoringTests
{
    [Test]
    public void ScoresAcceptedDuplicatesOnlyAndRanksTies()
    {
        var room = Room.Create(Guid.NewGuid(), "K7M4PX", TestGame.Configuration(columns: [new("city", "City"), new("name", "Name")]));
        for (var i = 0; i < 3; i++) room.Join(Guid.NewGuid());
        var ids = room.Members.Select(m => m.Id).ToArray();
        var round = Round.Start(room, DateTimeOffset.UtcNow);
        var cities = new[] { " Čačak ", "c\u030Cac\u030Cak", "Ćaćak", "Ćaćak" };
        for (var i = 0; i < 4; i++)
            round.SaveDraft(ids[i], [new("city", cities[i]), new("name", i < 2 ? "Čačak" : "")], round.StartedAt);
        var scorer = new RoundScorer();
        Assert.Throws<InvalidOperationException>(() => scorer.Calculate(round));
        round.Expire(round.EndsAt);
        foreach (var voter in ids.Take(2)) round.CastVote("city", voter, ids[3], true, round.EndsAt);
        round.CastVote("city", ids[0], ids[2], true, round.EndsAt);
        while (round.GetCurrentReview() is { } review) round.AdvanceReview(review.ReviewEndsAt);
        var players = scorer.Calculate(round).Players;
        players.Select(p => p.Total).Should().Equal(10, 10, 10, 0);
        players.Select(p => p.Rank).Should().Equal(1, 1, 1, 4);
        players.Single(p => p.MemberId == ids[0]).Cells[0].Answer.Should().Be(cities[0]);
        players.Single(p => p.MemberId == ids[2]).Cells[0].Points.Should().Be(10);
        players.Last().Cells.Select(c => c.Reason).Should().Equal(ScoreReason.Rejected, ScoreReason.Empty);
    }

    [TestCase(false, 20)]
    [TestCase(true, 10)]
    public void SoleAcceptedAnswerEarnsTwentyOnlyWhenEveryoneElseLeftItBlank(bool attempted, int expected)
    {
        var room = Room.Create(Guid.NewGuid(), "K7M4PX", TestGame.Configuration(columns: [new("city", "City")]));
        room.Join(Guid.NewGuid());
        room.Join(Guid.NewGuid());
        var ids = room.Members.Select(m => m.Id).ToArray();
        var round = Round.Start(room, DateTimeOffset.UtcNow);
        round.SaveDraft(ids[0], [new("city", "Niš")], round.StartedAt);
        round.SaveDraft(ids[1], [new("city", attempted ? "Wrong" : "  ")], round.StartedAt);
        round.Expire(round.EndsAt);
        if (attempted)
        {
            round.CastVote("city", ids[0], ids[1], true, round.EndsAt);
            round.CastVote("city", ids[2], ids[1], true, round.EndsAt);
        }
        while (round.GetCurrentReview() is { } review) round.AdvanceReview(review.ReviewEndsAt);

        var players = new RoundScorer().Calculate(round).Players;
        players.Single(p => p.MemberId == ids[0]).Cells.Single().Points.Should().Be(expected);
        players.Single(p => p.MemberId == ids[1]).Cells.Single().Reason
            .Should().Be(attempted ? ScoreReason.Rejected : ScoreReason.Empty);
        players.Where(p => p.MemberId != ids[0]).Should().OnlyContain(p => p.Total == 0);
    }
}
