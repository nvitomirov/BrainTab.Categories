using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Text;
using System.Text.Json;
using BrainTab.Categories.Api.Contracts;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;

namespace BrainTab.Categories.Api.Deployment;

internal sealed record DeploymentVersions(
    string ReleaseVersion,
    string BackendVersion,
    string FrontendVersion,
    string Revision);

internal static class DeploymentHosting
{
    private sealed record ReleaseManifest(string Release, string Backend, string Frontend);

    internal static DeploymentVersions Versions(IConfiguration configuration)
    {
        var revision = Revision(configuration);
        try
        {
            using var stream = File.OpenRead(Path.Combine(AppContext.BaseDirectory, "release-manifest.json"));
            var manifest = JsonSerializer.Deserialize<ReleaseManifest>(stream,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            if (manifest is not null)
            {
                var backend = typeof(Program).Assembly.GetName().Version?.ToString(3) ?? "unknown";
                return new(manifest.Release, backend, manifest.Frontend, revision);
            }
        }
        catch (Exception exception) when (exception is IOException or JsonException)
        {
            // Diagnostics stay available without exposing file-system details.
        }
        return new("unknown", "unknown", "unknown", revision);
    }

    private static ProbeResponse Probe(string status, DeploymentVersions versions)
        => new(status, versions.Revision, versions.ReleaseVersion, versions.BackendVersion, versions.FrontendVersion);
    internal static string Revision(IConfiguration configuration)
        => ValidateRevision(configuration["BRAINTAB_BUILD_REVISION"] ?? configuration["RENDER_GIT_COMMIT"] ?? CompiledRevision());

    internal static string CompiledRevision()
    {
        const string marker = "+sha.";
        var version = typeof(Program).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        var offset = version?.LastIndexOf(marker, StringComparison.Ordinal) ?? -1;
        return offset >= 0 ? ValidateRevision(version![(offset + marker.Length)..]) : "unknown";
    }

    internal static string PublicReleaseVersion()
    {
        var release = Versions(new ConfigurationBuilder().Build()).ReleaseVersion;
        return release is { Length: > 0 and <= 64 } && Regex.IsMatch(release, @"^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$",
            RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(50)) ? release : "unknown";
    }

    internal static bool IsCommitSha([NotNullWhen(true)] string? value)
        => value is { Length: 40 } && value.All(char.IsAsciiHexDigit);

    internal static string ValidateRevision(string? value)
        => IsCommitSha(value) ? value.ToLowerInvariant() : "unknown";

    internal static void RequireDatabase(IConfiguration configuration, string? connection)
    {
        if (configuration.GetValue<bool>("Deployment:RequireDatabase") && string.IsNullOrWhiteSpace(connection))
            throw new InvalidOperationException("Set BRAINTAB_POSTGRESQL before starting the deployed service.");
    }

    internal static void UseFrontendFiles(this WebApplication app)
    {
        if (app.Environment.WebRootFileProvider is NullFileProvider) return;
        app.UseStaticFiles(new StaticFileOptions
        {
            OnPrepareResponse = context =>
            {
                var name = context.File.Name;
                var extension = name.LastIndexOf('.');
                // Vite's eight-character hash can itself contain a dash.
                var separator = extension >= 9 && name[extension - 9] == '-'
                    ? extension - 9 : name.LastIndexOf('-');
                var versioned = context.Context.Request.Path.StartsWithSegments("/assets") &&
                    separator >= 0 && extension > separator + 6 &&
                    name[(separator + 1)..extension].All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');
                context.Context.Response.Headers.CacheControl = versioned
                    ? "public, max-age=31536000, immutable" : "no-cache";
            }
        });
    }

    internal static void MapFrontend(this WebApplication app)
    {
        var index = app.Environment.WebRootFileProvider.GetFileInfo("index.html");
        if (!index.Exists) return;

        var countryResolver = app.Services.GetRequiredService<ICountryResolver>();
        using var reader = new StreamReader(index.CreateReadStream());
        var template = reader.ReadToEnd();
        var english = Encoding.UTF8.GetBytes(template);
        var serbian = Encoding.UTF8.GetBytes(template.Replace(
            "<html lang=\"en\" data-default-language=\"en\">",
            "<html lang=\"sr-Latn\" data-default-language=\"sr-Latn\">",
            StringComparison.Ordinal));

        app.MapFallback("/index.html", ServeIndex);
        app.MapFallback(ServeIndex);

        async Task ServeIndex(HttpContext context)
        {
            var path = context.Request.Path;
            if ((!HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method)) ||
                path.StartsWithSegments("/api") || path.StartsWithSegments("/hubs") ||
                path.StartsWithSegments("/assets"))
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }

            var country = countryResolver.Resolve(context.Request.Headers);
            var html = string.Equals(country, "RS", StringComparison.OrdinalIgnoreCase)
                ? serbian : english;
            context.Response.ContentType = "text/html; charset=utf-8";
            context.Response.Headers.CacheControl = "private, no-cache, no-store";
            context.Response.ContentLength = html.Length;
            if (HttpMethods.IsGet(context.Request.Method))
                await context.Response.Body.WriteAsync(html, context.RequestAborted);
        }
    }

    internal static IResult Startup(IHostApplicationLifetime lifetime, IConfiguration configuration)
    {
        var versions = Versions(configuration);
        return lifetime.ApplicationStarted.IsCancellationRequested
            ? Results.Ok(Probe("started", versions))
            : Results.Json(Probe("starting", versions), statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    internal static async Task<IResult> ReadinessAsync(HttpContext context, IConfiguration configuration,
        IHostApplicationLifetime lifetime)
    {
        var versions = Versions(configuration);
        if (lifetime.ApplicationStarted.IsCancellationRequested &&
            context.RequestServices.GetService<CategoriesDbContext>() is { } database)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
            timeout.CancelAfter(TimeSpan.FromSeconds(3));
            try
            {
                if (!(await database.Database.GetPendingMigrationsAsync(timeout.Token)).Any())
                    return Results.Ok(Probe("ready", versions));
            }
            catch (Exception) when (!context.RequestAborted.IsCancellationRequested)
            {
                // Health responses must not expose provider diagnostics or credentials.
            }
        }
        return Results.Json(Probe("unavailable", versions), statusCode: StatusCodes.Status503ServiceUnavailable);
    }
}
