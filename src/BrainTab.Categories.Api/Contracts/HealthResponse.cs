namespace BrainTab.Categories.Api.Contracts;

public sealed record HealthResponse(string Revision)
{
    public string Status => "ok";
    public bool Mock => false;
}
