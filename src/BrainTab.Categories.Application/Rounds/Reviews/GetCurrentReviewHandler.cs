using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;

namespace BrainTab.Categories.Application.Rounds.Reviews;

public sealed class GetCurrentReviewHandler(
    ReviewMembership membership, IReviewRoomLookup rooms, IRoundReviewReader rounds, TimeProvider clock)
{
    public async Task<CurrentReview> HandleAsync(string roomCode, Guid roundId, CancellationToken cancellationToken)
    {
        var memberId = await membership.ResolveAsync(roomCode, roundId, cancellationToken);
        var round = await rounds.LoadAsync(roundId, cancellationToken);
        if (round is null || !round.Submissions.Any(submission => submission.MemberId == memberId))
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "The round was not found for this participant.");
        }

        var review = round.GetCurrentReview()
            ?? throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "The round has no active review.");
        var label = await rooms.FindColumnLabelAsync(round.RoomId, review.CategoryKey, cancellationToken);
        var now = clock.GetUtcNow();
        var votingOpen = now >= review.ReviewStartedAt && now < review.ReviewEndsAt;
        var answers = round.Submissions.OrderBy(submission => submission.MemberId)
            .SelectMany(submission => submission.Answers
                .Where(answer => answer.CategoryKey == review.CategoryKey && !string.IsNullOrWhiteSpace(answer.Text))
                .Select(answer => new CurrentReviewAnswer(
                    submission.MemberId, answer.Text, votingOpen && submission.MemberId != memberId)))
            .ToArray();

        return new CurrentReview(new CurrentReviewColumn(review.CategoryKey, label ?? review.CategoryKey), review.ReviewEndsAt, answers);
    }
}
