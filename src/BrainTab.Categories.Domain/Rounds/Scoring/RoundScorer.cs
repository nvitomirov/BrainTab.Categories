namespace BrainTab.Categories.Domain.Rounds.Scoring;

public sealed class RoundScorer
{
    public RoundScore Calculate(Round round)
    {
        if (round.Phase != RoundPhase.ReviewCompleted)
            throw new InvalidOperationException("Review is still in progress.");

        var cells = round.Submissions.ToDictionary(s => s.MemberId, _ => new List<AnswerScore>());
        foreach (var column in round.Categories.OrderBy(c => c.Position))
        {
            var answers = round.Submissions.Select(s =>
            {
                var text = s.Answers.SingleOrDefault(a => a.CategoryKey == column.Key)?.Text ?? string.Empty;
                var votes = round.Votes.Count(v => v.CategoryKey == column.Key && v.AuthorId == s.MemberId && v.IsRejection);
                return new { s.MemberId, Text = text, Votes = votes, Key = AnswerNormalizer.Normalize(text),
                    Rejected = round.IsAnswerRejected(column.Key, s.MemberId) };
            }).ToArray();
            var counts = answers.Where(a => !a.Rejected).CountBy(a => a.Key).ToDictionary();
            var onlyAnswer = answers.Count(a => a.Key.Length > 0) == 1;
            foreach (var answer in answers)
            {
                var reason = answer.Key.Length == 0 ? ScoreReason.Empty
                    : answer.Rejected ? ScoreReason.Rejected
                    : counts[answer.Key] > 1 ? ScoreReason.Duplicate : ScoreReason.Unique;
                var points = reason switch { ScoreReason.Unique => onlyAnswer ? 20 : 10, ScoreReason.Duplicate => 5, _ => 0 };
                cells[answer.MemberId].Add(new(column.Key, answer.Text, points, reason, answer.Votes, cells.Count - 1));
            }
        }

        var players = cells.Select(pair => new PlayerScore(pair.Key, pair.Value.Sum(c => c.Points), 0, pair.Value.ToArray()))
            .OrderByDescending(p => p.Total).ThenBy(p => p.MemberId).ToArray();
        for (var i = 0; i < players.Length; i++)
        {
            var tied = i > 0 && players[i - 1].Total == players[i].Total;
            players[i] = players[i] with { Rank = tied ? players[i - 1].Rank : i + 1 };
        }
        return new(players);
    }
}
