namespace BrainTab.Categories.Api.Deployment;

internal interface ICountryResolver
{
    string? Resolve(IHeaderDictionary headers);
}

internal sealed class HeaderCountryResolver : ICountryResolver
{
    private readonly string _header;

    public HeaderCountryResolver(IConfiguration configuration)
    {
        // Looking up the value alone cannot distinguish an absent key from JSON null or an object.
        var setting = configuration.GetSection("Deployment").GetChildren()
            .FirstOrDefault(child => child.Key.Equals("CountryHeader", StringComparison.OrdinalIgnoreCase));
        if (setting is null)
        {
            _header = "CF-IPCountry";
            return;
        }

        // HTTP field names are tokens (RFC 9110, section 5.6.2).
        if (setting.Value is not { Length: > 0 } name || setting.GetChildren().Any() ||
            !name.All(c => char.IsAsciiLetterOrDigit(c) || "!#$%&'*+-.^_`|~".Contains(c)))
            throw new InvalidCountryHeaderException();

        _header = name;
    }

    public string? Resolve(IHeaderDictionary headers)
    {
        var values = headers[_header];
        return values.Count == 1 && values[0] is { Length: 2 } code &&
            char.IsAsciiLetter(code[0]) && char.IsAsciiLetter(code[1]) ? code : null;
    }
}

internal sealed class InvalidCountryHeaderException() : InvalidOperationException(
    "Deployment:CountryHeader must be a single valid HTTP header name.");
