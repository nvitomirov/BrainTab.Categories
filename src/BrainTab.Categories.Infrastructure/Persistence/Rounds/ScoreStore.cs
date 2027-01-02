using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Scoring;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

internal static class ScoreStore
{
    internal static void Add(CategoriesDbContext database, Guid roundId, RoundScore score, DateTimeOffset now)
    {
        foreach (var p in score.Players)
        {
            database.Add(new StoredPlayerScore(roundId, p.MemberId, p.Total, p.Rank, now));
            foreach (var cell in p.Cells)
                database.Add(new StoredAnswerScore(roundId, p.MemberId, cell.ColumnId, cell.Answer,
                    (short)cell.Points, cell.Reason, (short)cell.RejectionVotes, (short)cell.EligibleVoters));
        }
    }

    internal static async Task<RoomStandingView[]> ReadStandingsAsync(CategoriesDbContext database, Guid roomId, CancellationToken token)
    {
        // Read the persisted contributions rather than recalculating historical answers or using the active roster.
        var totals = await (from score in database.Set<StoredPlayerScore>().AsNoTracking()
                            join round in database.Rounds.AsNoTracking() on score.RoundId equals round.Id
                            where round.RoomId == roomId && round.ScoredAt.HasValue
                            group score by score.MemberId into player
                            select new { MemberId = player.Key, Total = player.Sum(s => s.Total) })
            .OrderByDescending(p => p.Total).ThenBy(p => p.MemberId).ToArrayAsync(token);
        var ranked = new RoomStandingView[totals.Length];
        for (var i = 0; i < totals.Length; i++)
        {
            var rank = i > 0 && totals[i - 1].Total == totals[i].Total ? ranked[i - 1].Rank : i + 1;
            ranked[i] = new RoomStandingView(totals[i].MemberId, totals[i].Total, rank);
        }
        return ranked;
    }

    internal static async Task<RoundScore> ReadAsync(CategoriesDbContext database, Round round, string locale, CancellationToken token)
    {
        var players = await database.Set<StoredPlayerScore>().AsNoTracking().Where(p => p.RoundId == round.Id)
            .OrderBy(p => p.Rank).ThenBy(p => p.MemberId).ToListAsync(token);
        var cells = await database.Set<StoredAnswerScore>().AsNoTracking().Where(c => c.RoundId == round.Id)
            .ToDictionaryAsync(c => (c.MemberId, c.ColumnId), token);
        return new RoundScore(players.Select(p => new PlayerScore(p.MemberId, p.Total, p.Rank,
            round.Categories.OrderBy(c => c.Position).Select(column =>
            {
                var cell = cells[(p.MemberId, column.Key)];
                return new AnswerScore(cell.ColumnId, cell.Answer, cell.Points, cell.Reason,
                    cell.RejectionVotes, cell.EligibleVoters,
                    cell.Reason == ScoreReason.Empty
                        ? ResultExampleCatalog.Find(locale, cell.ColumnId, round.Letter)
                        : null);
            }).ToArray())).ToArray());
    }
}
