namespace BrainTab.Categories.Domain.Rounds;

public sealed class RoundVoteRejectedException(string message) : InvalidOperationException(message);
