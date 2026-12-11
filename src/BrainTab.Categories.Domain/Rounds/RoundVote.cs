namespace BrainTab.Categories.Domain.Rounds;

public sealed class RoundVote
{
    internal RoundVote(string categoryKey, Guid voterId, Guid authorId, bool isRejection)
    {
        CategoryKey = categoryKey;
        VoterId = voterId;
        AuthorId = authorId;
        IsRejection = isRejection;
    }

    public string CategoryKey { get; }
    public Guid VoterId { get; }
    public Guid AuthorId { get; }
    public bool IsRejection { get; private set; }

    internal void SetDecision(bool isRejection) => IsRejection = isRejection;
}
