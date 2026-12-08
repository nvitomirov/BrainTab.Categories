namespace BrainTab.Scattegories.Domain.Rounds;

public sealed class RoundSubmission
{
    internal RoundSubmission(Guid memberId)
    {
        MemberId = memberId;
    }

    public Guid MemberId { get; }
    public IReadOnlyList<RoundAnswer> Answers { get; private set; } = [];
    public DateTimeOffset? SubmittedAt { get; private set; }

    internal void Save(IReadOnlyList<RoundAnswer> answers, DateTimeOffset? submittedAt)
    {
        Answers = Array.AsReadOnly(answers.ToArray());
        SubmittedAt = submittedAt;
    }
}
