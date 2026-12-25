namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

internal static class ResultExampleCatalog
{
    private static readonly IReadOnlyDictionary<(string Locale, string Category, string Letter), string> Examples =
        new Dictionary<(string, string, string), string>
        {
            [("sr-Latn", "city", "A")] = "Aranđelovac",
            [("sr-Latn", "city", "B")] = "Beograd",
            [("sr-Latn", "city", "C")] = "Cetinje",
            [("sr-Latn", "city", "Č")] = "Čačak",
            [("sr-Latn", "city", "Ć")] = "Ćuprija",
            [("sr-Latn", "city", "D")] = "Dubrovnik",
            [("sr-Latn", "city", "Dž")] = "Džakarta",
            [("sr-Latn", "city", "Đ")] = "Đakovica",
            [("sr-Latn", "city", "E")] = "Eindhoven",
            [("sr-Latn", "city", "F")] = "Firenca",
            [("sr-Latn", "city", "G")] = "Gornji Milanovac",
            [("sr-Latn", "city", "H")] = "Helsinki",
            [("sr-Latn", "city", "I")] = "Istanbul",
            [("sr-Latn", "city", "J")] = "Jagodina",
            [("sr-Latn", "city", "K")] = "Kragujevac",
            [("sr-Latn", "city", "L")] = "Leskovac",
            [("sr-Latn", "city", "Lj")] = "Ljubljana",
            [("sr-Latn", "city", "M")] = "Mostar",
            [("sr-Latn", "city", "N")] = "Niš",
            [("sr-Latn", "city", "Nj")] = "Njujork",
            [("sr-Latn", "city", "O")] = "Oslo",
            [("sr-Latn", "city", "P")] = "Pančevo",
            [("sr-Latn", "city", "R")] = "Rim",
            [("sr-Latn", "city", "S")] = "Subotica",
            [("sr-Latn", "city", "Š")] = "Šabac",
            [("sr-Latn", "city", "T")] = "Tivat",
            [("sr-Latn", "city", "U")] = "Užice",
            [("sr-Latn", "city", "V")] = "Valjevo",
            [("sr-Latn", "city", "Z")] = "Zrenjanin",
            [("sr-Latn", "city", "Ž")] = "Ženeva",
            [("en", "city", "A")] = "Amsterdam",
            [("en", "city", "B")] = "Berlin",
            [("en", "city", "C")] = "Chicago",
            [("en", "city", "D")] = "Dublin",
            [("en", "city", "E")] = "Edinburgh",
            [("en", "city", "F")] = "Florence",
            [("en", "city", "G")] = "Geneva",
            [("en", "city", "H")] = "Helsinki",
            [("en", "city", "I")] = "Istanbul",
            [("en", "city", "J")] = "Jakarta",
            [("en", "city", "K")] = "Kyoto",
            [("en", "city", "L")] = "London",
            [("en", "city", "M")] = "Madrid",
            [("en", "city", "N")] = "Nairobi",
            [("en", "city", "O")] = "Oslo",
            [("en", "city", "P")] = "Paris",
            [("en", "city", "Q")] = "Quebec City",
            [("en", "city", "R")] = "Rome",
            [("en", "city", "S")] = "Sydney",
            [("en", "city", "T")] = "Tokyo",
            [("en", "city", "U")] = "Utrecht",
            [("en", "city", "V")] = "Vienna",
            [("en", "city", "W")] = "Warsaw",
            [("en", "city", "X")] = "Xi'an",
            [("en", "city", "Y")] = "Yokohama",
            [("en", "city", "Z")] = "Zurich"
        };

    internal static string? Find(string locale, string category, string letter)
    {
        var catalogLocale = locale.StartsWith("sr", StringComparison.OrdinalIgnoreCase)
            ? "sr-Latn"
            : locale.StartsWith("en", StringComparison.OrdinalIgnoreCase) ? "en" : locale;
        if (Examples.TryGetValue((catalogLocale, category, letter), out var example)) return example;
        Console.Error.WriteLine($"BE-10 example lookup miss: locale={locale}; normalized={catalogLocale}; category={category}; letter={letter}");
        return null;
    }
}
