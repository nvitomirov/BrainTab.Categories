namespace BrainTab.Categories.Api.Contracts;

public sealed record ProbeResponse(string Status, string Revision);

public sealed record HealthResponse(string Revision)
{
    public string Status => "ok";
    public bool Mock => false;
}
