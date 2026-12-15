using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Scoring;

namespace BrainTab.Categories.Application.Rounds.Commands.FinalizeRound;

public sealed class FinalizeRoundHandler(RoundScorer scorer)
{
    public RoundScore Handle(Round round, DateTimeOffset now)
    {
        var scores = scorer.Calculate(round);
        round.MarkScored(now);
        return scores;
    }
}
