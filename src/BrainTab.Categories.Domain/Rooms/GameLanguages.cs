namespace BrainTab.Categories.Domain.Rooms;

public static class GameLanguages
{
    public const string Serbian = "sr-Latn";
    public const string English = "en";

    private static readonly IReadOnlyList<string> SerbianLetters = Array.AsReadOnly(
        "A B C Č Ć D Dž Đ E F G H I J K L Lj M N Nj O P R S Š T U V Z Ž".Split(' '));
    private static readonly IReadOnlyList<string> EnglishLetters = Array.AsReadOnly(
        "A B C D E F G H I J K L M N O P Q R S T U V W X Y Z".Split(' '));

    private static readonly (string Key, string SerbianLabel, string EnglishLabel)[] Categories =
    [
        ("city", "Grad", "City"),
        ("country", "Država", "Country"),
        ("mountain", "Planina", "Mountain"),
        ("animal", "Životinja", "Animal"),
        ("plant", "Biljka", "Plant"),
        ("object", "Predmet", "Object"),
        ("name", "Ime", "Name")
    ];

    private static readonly IReadOnlyList<RoomColumn> SerbianColumns = Array.AsReadOnly(
        Categories.Select(c => new RoomColumn(c.Key, c.SerbianLabel)).ToArray());
    private static readonly IReadOnlyList<RoomColumn> EnglishColumns = Array.AsReadOnly(
        Categories.Select(c => new RoomColumn(c.Key, c.EnglishLabel)).ToArray());

    public static IReadOnlyList<string> AlphabetFor(string gameLanguage) => gameLanguage switch
    {
        Serbian => SerbianLetters,
        English => EnglishLetters,
        _ => throw new ArgumentOutOfRangeException(nameof(gameLanguage))
    };

    public static IReadOnlyList<RoomColumn> ColumnsFor(string gameLanguage) => gameLanguage switch
    {
        Serbian => SerbianColumns,
        English => EnglishColumns,
        _ => throw new ArgumentOutOfRangeException(nameof(gameLanguage))
    };
}
