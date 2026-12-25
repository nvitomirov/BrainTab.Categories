namespace BrainTab.Categories.Api.Contracts;

public sealed record ProbeResponse(
    string Status,
    string Revision,
    string ReleaseVersion,
    string BackendVersion,
    string FrontendVersion);

public sealed record HealthResponse(
    string Revision,
    string ReleaseVersion,
    string BackendVersion,
    string FrontendVersion)
{
    public string Status => "ok";
    public bool Mock => false;
}
