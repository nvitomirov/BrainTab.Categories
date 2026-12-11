namespace BrainTab.Categories.Application.Rounds.Reviews;

public sealed record CurrentReview(
    CurrentReviewColumn Column, DateTimeOffset EndsAt, IReadOnlyList<CurrentReviewAnswer> Answers);

public sealed record CurrentReviewColumn(string Id, string Name);

public sealed record CurrentReviewAnswer(Guid AuthorId, string Text, bool CanVote);
