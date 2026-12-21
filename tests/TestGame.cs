using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories;

// Test fixtures keep domain and persistence tests independent of a running catalog.
internal static class TestGame
{
    public static readonly GameLanguage Serbian = new("sr-Latn",
        "A B C Č Ć D Dž Đ E F G H I J K L Lj M N Nj O P R S Š T U V Z Ž".Split(' '),
        [new("city", "Grad"), new("country", "Država"), new("mountain", "Planina"), new("animal", "Životinja"),
            new("plant", "Biljka"), new("object", "Predmet"), new("name", "Ime")]);

    public static Room CreateRoom(Guid participantId, string code, int playerCapacity = RoomConfiguration.DefaultPlayerCapacity)
        => Room.Create(participantId, code, Configuration(playerCapacity));

    public static RoomConfiguration Configuration(int playerCapacity = RoomConfiguration.DefaultPlayerCapacity,
        IReadOnlyList<RoomColumn>? columns = null, TimeSpan? roundDuration = null, string? gameLanguage = null)
    {
        var language = gameLanguage == "en"
            ? new GameLanguage("en", "A B C D E F G H I J K L M N O P Q R S T U V W X Y Z".Split(' '), [new("city", "City")])
            : Serbian;
        return RoomConfiguration.Create(language, new RoomSelection(playerCapacity, columns, roundDuration, gameLanguage));
    }
}
