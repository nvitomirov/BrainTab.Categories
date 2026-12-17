using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;

namespace BrainTab.Categories.Api.Deployment;

internal static class DeploymentHosting
{
    internal static string Revision(IConfiguration configuration)
        => ValidateRevision(configuration["BRAINTAB_BUILD_REVISION"] ?? configuration["RENDER_GIT_COMMIT"]);

    internal static string ValidateRevision(string? value)
        => value is { Length: 40 } && value.All(char.IsAsciiHexDigit) ? value.ToLowerInvariant() : "unknown";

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
        => app.MapFallback(async context =>
        {
            var path = context.Request.Path;
            var index = app.Environment.WebRootFileProvider.GetFileInfo("index.html");
            if ((!HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method)) ||
                path.StartsWithSegments("/api") || path.StartsWithSegments("/hubs") ||
                path.StartsWithSegments("/assets") || !index.Exists)
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }

            context.Response.ContentType = "text/html; charset=utf-8";
            context.Response.Headers.CacheControl = "no-cache";
            await context.Response.SendFileAsync(index, context.RequestAborted);
        });

    internal static async Task<IResult> ReadinessAsync(HttpContext context, IConfiguration configuration)
    {
        var revision = Revision(configuration);
        var database = context.RequestServices.GetService<CategoriesDbContext>();
        if (database is not null)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
            timeout.CancelAfter(TimeSpan.FromSeconds(3));
            try
            {
                if (!(await database.Database.GetPendingMigrationsAsync(timeout.Token)).Any())
                    return Results.Ok(new { status = "ready", revision });
            }
            catch (Exception) when (!context.RequestAborted.IsCancellationRequested)
            {
                // Health responses must not expose provider diagnostics or credentials.
            }
        }
        return Results.Json(new { status = "unavailable", revision }, statusCode: StatusCodes.Status503ServiceUnavailable);
    }
}
