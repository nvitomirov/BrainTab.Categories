using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds.Events;

namespace BrainTab.Categories.Domain.Rounds;

public sealed class Round
{
    public string Letter { get; private set; } = null!;
    public string? DiscardedLetter { get; private set; }
    public bool IsPreviewing { get; private set; }
    private static readonly TimeSpan PreviewDuration = TimeSpan.FromSeconds(15);

    private readonly List<RoundSubmission> _submissions = [];
    private readonly List<RoundCategory> _categories = [];
    private readonly List<RoundVote> _votes = [];
    private RoundReviewStarted? _review;
    private long ReviewDurationTicks { get; set; } = RoomConfiguration.DefaultReviewDurationPerCategory.Ticks;

    private Round(Guid roomId, DateTimeOffset startedAt, DateTimeOffset endsAt)
    {
        RoomId = roomId;
        StartedAt = startedAt;
        EndsAt = endsAt;
    }

    public Guid Id { get; private set; } = Guid.NewGuid();
    public Guid RoomId { get; }
    public DateTimeOffset StartedAt { get; private set; }
    public DateTimeOffset EndsAt { get; private set; }
    public TimeSpan ReviewDuration => TimeSpan.FromTicks(ReviewDurationTicks);
    public IReadOnlyList<RoundCategory> Categories => _categories.AsReadOnly();
    public IReadOnlyList<RoundSubmission> Submissions => _submissions.AsReadOnly();
    public IReadOnlyList<RoundVote> Votes => _votes.AsReadOnly();
    public DateTimeOffset? ScoredAt { get; private set; }

    public bool ConfirmContinuation(Guid memberId)
    {
        if (!ScoredAt.HasValue) throw new InvalidOperationException("Results are not available.");
        var submission = GetSubmission(memberId);
        if (submission.ReadyForNext) return false;
        submission.ConfirmReadiness();
        return true;
    }

    public void Admit(Guid memberId, DateTimeOffset now)
    {
        if ((IsPreviewing || Phase == RoundPhase.Answering && now < EndsAt) && !_submissions.Any(s => s.MemberId == memberId))
            _submissions.Add(new RoundSubmission(memberId));
    }

    public void RemovePreviewParticipant(Guid memberId)
    {
        if (IsPreviewing) _submissions.RemoveAll(submission => submission.MemberId == memberId);
    }

    public bool CanRedraw(Room room, DateTimeOffset now) =>
        IsPreviewing && DiscardedLetter is null && now < EndsAt && room.RemainingLetters().Count > 0;

    public void Redraw(Room room, DateTimeOffset now)
    {
        if (!CanRedraw(room, now))
            throw new InvalidOperationException("No redraw is available.");
        var remaining = room.RemainingLetters();
        var next = remaining[System.Security.Cryptography.RandomNumberGenerator.GetInt32(remaining.Count)];
        room.ReserveLetter(next);
        DiscardedLetter = Letter;
        Letter = next;
    }

    public void ConfirmPreview(DateTimeOffset now, TimeSpan roundDuration)
    {
        if (!IsPreviewing) throw new InvalidOperationException("Letter preview is closed.");
        ArgumentOutOfRangeException.ThrowIfLessThanOrEqual(roundDuration, TimeSpan.Zero);
        IsPreviewing = false;
        StartedAt = now;
        EndsAt = now + roundDuration;
    }

    public void MarkScored(DateTimeOffset now)
    {
        if (ReviewCompletedAt is null || ScoredAt.HasValue)
            throw new InvalidOperationException("Round cannot be scored.");
        ScoredAt = now;
    }

    public DateTimeOffset? ReviewEndsAt { get; private set; }
    public DateTimeOffset? ReviewCompletedAt { get; private set; }
    public RoundPhase Phase => IsPreviewing ? RoundPhase.Preview : ReviewCompletedAt.HasValue ? RoundPhase.ReviewCompleted
        : _review is null ? RoundPhase.Answering : RoundPhase.Reviewing;

    public RoundReviewStarted? GetCurrentReview() => ReviewCompletedAt.HasValue ? null : _review;

    public static Round Start(Room room, DateTimeOffset startedAt)
    {
        ArgumentNullException.ThrowIfNull(room);
        var alphabet = room.RemainingLetters();
        if (alphabet.Count == 0) throw new InvalidOperationException("No letters remain.");
        var index = System.Security.Cryptography.RandomNumberGenerator.GetInt32(alphabet.Count);
        return Start(room, startedAt, alphabet[index]);
    }

    public static Round Start(Room room, DateTimeOffset startedAt, string letter)
    {
        ArgumentNullException.ThrowIfNull(room);
        if (!room.Configuration.Alphabet.Contains(letter, StringComparer.Ordinal))
        {
            throw new ArgumentException("Choose a letter from the current alphabet.", nameof(letter));
        }
        if (room.Columns.Count == 0 || room.Columns.Select(column => column.Key).Distinct(StringComparer.Ordinal).Count() != room.Columns.Count)
        {
            throw new InvalidOperationException("A round must have at least one category and each category key must be unique.");
        }

        var round = Start(room.Id, startedAt, room.Configuration.RoundDuration);
        round.Letter = letter;
        round.IsPreviewing = room.Configuration.PreviewLetters;
        if (round.IsPreviewing) round.EndsAt = startedAt + PreviewDuration;
        round.ReviewDurationTicks = room.Configuration.ReviewDurationPerCategory.Ticks;
        round._categories.AddRange(room.Columns.Select((column, position) => new RoundCategory(column.Key, position)));
        round._submissions.AddRange(room.Members.Where(m => !m.LeftAt.HasValue).Select(member => new RoundSubmission(member.Id)));

        room.ReserveLetter(letter);
        return round;
    }

    private static Round Start(Guid roomId, DateTimeOffset startedAt, TimeSpan roundDuration)
    {
        if (roomId == Guid.Empty)
        {
            throw new ArgumentException("A round must belong to a room.", nameof(roomId));
        }

        ArgumentOutOfRangeException.ThrowIfLessThanOrEqual(roundDuration, TimeSpan.Zero);

        return new Round(roomId, startedAt, startedAt + roundDuration);
    }

    public RoundSubmission GetSubmission(Guid memberId)
        => _submissions.Find(submission => submission.MemberId == memberId)
            ?? throw new InvalidOperationException("The member is not a participant in this round.");

    public void SaveAnswer(Guid memberId, RoundAnswer answer, DateTimeOffset now)
    {
        if (!_categories.Exists(category => category.Key == answer.CategoryKey))
        {
            throw new ArgumentException("The column does not belong to this round.", nameof(answer));
        }

        var answers = GetSubmission(memberId).Answers.Where(a => a.CategoryKey != answer.CategoryKey).ToList();
        if (!string.IsNullOrWhiteSpace(answer.Text))
        {
            answers.Add(answer);
        }

        SaveDraft(memberId, answers, now);
    }

    public void SaveDraft(Guid memberId, IReadOnlyList<RoundAnswer> answers, DateTimeOffset now)
        => SaveAnswers(memberId, answers, now, submittedAt: null);

    public (bool IsFirstSubmission, RoundReviewStarted? Review) SubmitSavedAnswers(Guid memberId, DateTimeOffset now)
    {
        var isFirst = _submissions.All(submission => submission.SubmittedAt is null);
        var review = SubmitAnswers(memberId, GetSubmission(memberId).Answers, now);
        return (isFirst, review);
    }

    public RoundReviewStarted? SubmitAnswers(Guid memberId, IReadOnlyList<RoundAnswer> answers, DateTimeOffset now)
    {
        SaveAnswers(memberId, answers, now, submittedAt: now);

        return _submissions.All(submission => submission.SubmittedAt.HasValue)
            ? StartReview(now)
            : null;
    }

    public RoundReviewStarted? Expire(DateTimeOffset now)
        => Phase == RoundPhase.Answering && now >= EndsAt ? StartReview(now) : null;

    private int FilledAnswers(string categoryKey) => _submissions.Count(submission =>
        submission.Answers.Any(answer => answer.CategoryKey == categoryKey && !string.IsNullOrWhiteSpace(answer.Text)));

    private bool HasEveryoneVoted(string categoryKey)
    {
        var required = FilledAnswers(categoryKey) * (_submissions.Count - 1);
        return required > 0 && _votes.Count(vote => vote.CategoryKey == categoryKey) == required;
    }

    public RoundReviewStarted? AdvanceReview(DateTimeOffset now)
    {
        if (GetCurrentReview() is not { } active ||
            (now < active.ReviewEndsAt && !HasEveryoneVoted(active.CategoryKey)))
            return null;

        var position = _categories.Single(category => category.Key == active.CategoryKey).Position;
        var next = _categories.Where(category => category.Position > position).MinBy(category => category.Position);
        if (next is not null)
            return StartReview(now, next.Key);

        ReviewEndsAt = null;
        ReviewCompletedAt = now;
        return null;
    }

    public void CastVote(string categoryKey, Guid voterId, Guid authorId, bool isRejection, DateTimeOffset now)
    {
        if (ReviewCompletedAt.HasValue || _review is null || now < _review.ReviewStartedAt || now >= _review.ReviewEndsAt)
        {
            throw new RoundVoteRejectedException("Voting is closed.");
        }

        if (_review.CategoryKey != categoryKey)
        {
            throw new RoundVoteRejectedException("Voting is limited to the active category.");
        }

        if (voterId == authorId)
        {
            throw new RoundVoteRejectedException("A player cannot vote on their own answer.");
        }

        if (!_submissions.Exists(submission => submission.MemberId == voterId))
        {
            throw new RoundVoteRejectedException("The voter is not a participant in this round.");
        }

        var author = _submissions.Find(submission => submission.MemberId == authorId);
        if (author is null || !author.Answers.Any(answer =>
                answer.CategoryKey == categoryKey && !string.IsNullOrWhiteSpace(answer.Text)))
        {
            throw new RoundVoteRejectedException("A vote requires a filled answer.");
        }

        var vote = _votes.Find(vote =>
            vote.CategoryKey == categoryKey && vote.VoterId == voterId && vote.AuthorId == authorId);
        if (vote is not null)
            throw new RoundVoteRejectedException("This answer has already been rated.");

        _votes.Add(new RoundVote(categoryKey, voterId, authorId, isRejection));
    }

    public bool IsAnswerRejected(string categoryKey, Guid authorId)
    {
        GetSubmission(authorId);
        var eligibleVoterCount = _submissions.Count - 1;
        var rejections = _votes.Count(vote => vote.CategoryKey == categoryKey
            && vote.AuthorId == authorId && vote.IsRejection);
        return rejections > eligibleVoterCount / 2;
    }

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
            if (!_categories.Exists(category => category.Key == answer.CategoryKey) || !categories.Add(answer.CategoryKey))
            {
                throw new ArgumentException("Each answer must belong to a distinct category in this round.", nameof(answers));
            }
        }

        submission.Save(answers, submittedAt);
    }

    private RoundReviewStarted StartReview(DateTimeOffset now)
    {
        var firstCategory = _categories.MinBy(category => category.Position)
            ?? throw new InvalidOperationException("The round has no review categories.");

        return StartReview(now, firstCategory.Key);
    }

    private RoundReviewStarted StartReview(DateTimeOffset now, string categoryKey)
    {
        var duration = FilledAnswers(categoryKey) == 0 ? TimeSpan.FromSeconds(3) : ReviewDuration;
        _review = new RoundReviewStarted(RoomId, Id, categoryKey, now, now + duration);
        ReviewEndsAt = _review.ReviewEndsAt;
        return _review;
    }
}
