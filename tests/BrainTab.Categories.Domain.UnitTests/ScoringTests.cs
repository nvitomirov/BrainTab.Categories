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
        var room = Room.Create(Guid.NewGuid(), "K7M4PX", RoomConfiguration.Create(columns: [new("city", "City"), new("name", "Name")]));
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
}
