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
        _header = configuration["Deployment:CountryHeader"] ?? "CF-IPCountry";
        // HTTP field names are tokens (RFC 9110, section 5.6.2).
        if (_header.Length == 0 || !_header.All(c => char.IsAsciiLetterOrDigit(c) || "!#$%&'*+-.^_`|~".Contains(c)))
            throw new InvalidCountryHeaderException();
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
