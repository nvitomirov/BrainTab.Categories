using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;

namespace BrainTab.Categories.Application.Rounds.Queries.GetCurrentReview;

public sealed record CurrentReview(
    CurrentReviewColumn Column, DateTimeOffset EndsAt, IReadOnlyList<CurrentReviewAnswer> Answers)
{
    public static CurrentReview FromRound(Round round, RoundReviewStarted review, Guid memberId,
        string? label, DateTimeOffset now)
    {
        var votingOpen = now >= review.ReviewStartedAt && now < review.ReviewEndsAt;
        var myVotes = round.Votes.Where(vote => vote.CategoryKey == review.CategoryKey && vote.VoterId == memberId)
            .ToDictionary(vote => vote.AuthorId, vote => (bool?)!vote.IsRejection);
        var answers = round.Submissions.OrderBy(submission => submission.MemberId)
            .SelectMany(submission => submission.Answers
                .Where(answer => answer.CategoryKey == review.CategoryKey && !string.IsNullOrWhiteSpace(answer.Text))
                .Select(answer => new CurrentReviewAnswer(
                    submission.MemberId, answer.Text, votingOpen && submission.MemberId != memberId,
                    myVotes.GetValueOrDefault(submission.MemberId))))
            .ToArray();

        return new CurrentReview(new CurrentReviewColumn(review.CategoryKey, label ?? review.CategoryKey), review.ReviewEndsAt, answers);
    }
}

public sealed record CurrentReviewColumn(string Id, string Name);

public sealed record CurrentReviewAnswer(Guid AuthorId, string Text, bool CanVote, bool? MyVote = null);
