namespace BrainTab.Categories.Domain.Rounds.Scoring;

internal static class AnswerNormalizer
{
    public static string Normalize(string answer) => answer.Trim().Normalize().ToUpperInvariant();
}
