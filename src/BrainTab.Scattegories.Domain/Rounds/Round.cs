using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds.Events;

namespace BrainTab.Scattegories.Domain.Rounds;

public sealed class Round
{
    private readonly Dictionary<Guid, RoundSubmission> _submissions = [];
    private readonly Dictionary<string, RoundCategory> _categories = new(StringComparer.Ordinal);
    private TimeSpan _reviewDuration;
    private RoundReviewStarted? _review;

    private Round(Guid roomId, DateTimeOffset startedAt, DateTimeOffset endsAt)
    {
        RoomId = roomId;
        StartedAt = startedAt;
        EndsAt = endsAt;
    }

    public Guid Id { get; private set; } = Guid.NewGuid();
    public Guid RoomId { get; }
    public DateTimeOffset StartedAt { get; }
    public DateTimeOffset EndsAt { get; }
    public RoundPhase Phase => _review is null ? RoundPhase.Answering : RoundPhase.Reviewing;

    public static Round Start(Room room, DateTimeOffset startedAt)
    {
        ArgumentNullException.ThrowIfNull(room);
        if (room.Columns.Count == 0)
        {
            throw new InvalidOperationException("A round must have at least one category.");
        }

        var round = Start(room.Id, startedAt, room.Configuration.RoundDuration);
        round._reviewDuration = room.Configuration.ReviewDurationPerCategory;

        foreach (var (column, position) in room.Columns.Select((column, position) => (column, position)))
        {
            round._categories.Add(column.Key, new RoundCategory(column.Key, position));
        }

        foreach (var member in room.Members)
        {
            round._submissions.Add(member.Id, new RoundSubmission(member.Id));
        }

        return round;
    }

    public static Round Start(Guid roomId, DateTimeOffset startedAt, TimeSpan roundDuration)
    {
        if (roomId == Guid.Empty)
        {
            throw new ArgumentException("A round must belong to a room.", nameof(roomId));
        }

        ArgumentOutOfRangeException.ThrowIfLessThanOrEqual(roundDuration, TimeSpan.Zero);

        return new Round(roomId, startedAt, startedAt + roundDuration);
    }

    public RoundSubmission GetSubmission(Guid memberId)
        => _submissions.TryGetValue(memberId, out var submission)
            ? submission
            : throw new InvalidOperationException("The member is not a participant in this round.");

    public void SaveDraft(Guid memberId, IReadOnlyList<RoundAnswer> answers, DateTimeOffset now)
        => SaveAnswers(memberId, answers, now, submittedAt: null);

    public RoundReviewStarted? SubmitAnswers(Guid memberId, IReadOnlyList<RoundAnswer> answers, DateTimeOffset now)
    {
        SaveAnswers(memberId, answers, now, submittedAt: now);

        return _submissions.Values.All(submission => submission.SubmittedAt.HasValue)
            ? StartReview(now)
            : null;
    }

    public RoundReviewStarted? Expire(DateTimeOffset now)
        => Phase == RoundPhase.Answering && now >= EndsAt ? StartReview(now) : null;

    private void SaveAnswers(Guid memberId, IReadOnlyList<RoundAnswer> answers, DateTimeOffset now, DateTimeOffset? submittedAt)
    {
        ArgumentNullException.ThrowIfNull(answers);
        if (Phase != RoundPhase.Answering || now >= EndsAt)
        {
            throw new InvalidOperationException("Answer entry is closed.");
        }

        var submission = GetSubmission(memberId);
        if (submission.SubmittedAt.HasValue)
        {
            throw new InvalidOperationException("The member has already submitted final answers.");
        }

        var categories = new HashSet<string>(StringComparer.Ordinal);
        foreach (var answer in answers)
        {
            if (!_categories.ContainsKey(answer.CategoryKey) || !categories.Add(answer.CategoryKey))
            {
                throw new ArgumentException("Each answer must belong to a distinct category in this round.", nameof(answers));
            }
        }

        submission.Save(answers, submittedAt);
    }

    private RoundReviewStarted StartReview(DateTimeOffset now)
    {
        var firstCategory = _categories.Values.MinBy(category => category.Position)
            ?? throw new InvalidOperationException("The round has no review categories.");

        _review = new RoundReviewStarted(RoomId, Id, firstCategory.Key, now, now + _reviewDuration);
        return _review;
    }
}
