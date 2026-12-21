using BrainTab.Categories.Application.Abstractions;

namespace BrainTab.Categories.Application.Rooms.Queries.GetGameLanguages;

public sealed record GameLanguageOption(string Locale, IReadOnlyList<string> Alphabet, CategoryOption[] Columns);
public sealed record CategoryOption(string Id, string Name);

public sealed class GetGameLanguagesHandler(IGameLanguageCatalog catalog)
{
    public async Task<GameLanguageOption[]> HandleAsync(CancellationToken cancellationToken)
    {
        var languages = await catalog.ReadLanguagesAsync(cancellationToken);
        return languages.Select(language => new GameLanguageOption(language.Locale, language.Alphabet,
            language.Columns.Select(column => new CategoryOption(column.Key, column.Label)).ToArray())).ToArray();
    }
}
