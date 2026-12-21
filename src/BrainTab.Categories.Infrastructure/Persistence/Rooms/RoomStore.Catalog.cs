using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed partial class RoomStore
{
    public async Task<IReadOnlyList<GameLanguage>> ReadLanguagesAsync(CancellationToken cancellationToken)
    {
        // One statement gives each read a consistent catalog, including missing translations.
        var rows = await (
            from language in database.Set<GameAlphabet>()
            from category in database.Set<DefaultCategory>()
            join translation in database.Set<DefaultCategoryTranslation>()
                on new { CategoryId = category.Id, language.Locale }
                equals new { translation.CategoryId, translation.Locale } into translations
            from translation in translations.DefaultIfEmpty()
            orderby language.Locale, category.SortOrder
            select new { language.Locale, language.Alphabet, category.Id, Name = translation.Name ?? "" }
        ).ToListAsync(cancellationToken);

        return rows.GroupBy(row => row.Locale)
            .Select(group => new GameLanguage(group.Key, group.First().Alphabet,
                group.Select(row => new RoomColumn(row.Id, row.Name)).ToArray()))
            .Where(language => language.IsComplete)
            .OrderByDescending(language => language.Locale == GameLanguage.DefaultLocale)
            .ToArray();
    }
}
