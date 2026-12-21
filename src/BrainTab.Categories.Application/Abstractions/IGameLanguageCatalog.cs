using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Abstractions;

public interface IGameLanguageCatalog
{
    Task<IReadOnlyList<GameLanguage>> ReadLanguagesAsync(CancellationToken cancellationToken);
}
