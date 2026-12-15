namespace BrainTab.Categories.Domain.Rounds;

public sealed class RoundSubmission
{
    internal RoundSubmission(Guid memberId)
    {
        MemberId = memberId;
    }

    public Guid MemberId { get; }
    public IReadOnlyList<RoundAnswer> Answers { get; private set; } = [];
    public DateTimeOffset? SubmittedAt { get; private set; }

    public bool ReadyForNext { get; private set; }

    internal void ConfirmReadiness() => ReadyForNext = true;

    internal void Save(IReadOnlyList<RoundAnswer> answers, DateTimeOffset? submittedAt)
    {
        Answers = Array.AsReadOnly(answers.ToArray());
        SubmittedAt = submittedAt;
    }
}
