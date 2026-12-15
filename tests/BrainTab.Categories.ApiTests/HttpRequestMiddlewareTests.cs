using BrainTab.Categories.Api.Observability.Logging;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public class HttpRequestMiddlewareTests
{
    private sealed class Clock : TimeProvider
    {
        public long Milliseconds { get; set; }
        public override long TimestampFrequency => 1000;
        public override long GetTimestamp() => Milliseconds;
    }

    private sealed class Capture : ILogger<HttpRequestLoggingMiddleware>
    {
        public List<(LogLevel Level, Dictionary<string, object?> Fields)> Entries { get; } = [];
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            Assert.That(exception, Is.Null);
            var properties = (IEnumerable<KeyValuePair<string, object?>>)(object)state!;
            Entries.Add((level, properties.ToDictionary()));
        }
    }

    private sealed class StartedResponse : HttpResponseFeature
    {
        public override bool HasStarted => true;
    }

    private static Task Invoke(HttpContext context, RequestDelegate next, Capture log, Clock? clock = null)
    {
        var middleware = new HttpRequestLoggingMiddleware(next, log,
            Options.Create(new HttpRequestLoggingOptions()), clock ?? new Clock());
        return middleware.InvokeAsync(context);
    }

    [TestCase(200, "Success", LogLevel.Information)]
    [TestCase(302, "Redirected", LogLevel.Information)]
    [TestCase(400, "Rejected", LogLevel.Information)]
    [TestCase(401, "Unauthorized", LogLevel.Information)]
    [TestCase(403, "Forbidden", LogLevel.Information)]
    [TestCase(404, "NotFound", LogLevel.Information)]
    [TestCase(409, "Conflict", LogLevel.Information)]
    [TestCase(429, "RateLimited", LogLevel.Warning)]
    [TestCase(500, "Failed", LogLevel.Error)]
    [TestCase(503, "Failed", LogLevel.Error)]
    public async Task ClassifiesFinalStatus(int status, string outcome, LogLevel level)
    {
        var log = new Capture();
        var context = new DefaultHttpContext();
        context.SetEndpoint(new RouteEndpoint(_ => Task.CompletedTask, RoutePatternFactory.Parse("/api/rooms/{code}"),
            0, null, null));
        await Invoke(context, c =>
        {
            c.Response.StatusCode = status;
            return Task.CompletedTask;
        }, log);
        var entry = log.Entries.Single();
        Assert.That(entry.Level, Is.EqualTo(level));
        Assert.That(entry.Fields["outcome"], Is.EqualTo(outcome));
        Assert.That(entry.Fields["routeTemplate"], Is.EqualTo("/api/rooms/{code}"));
    }

    [TestCase(500, 200, false, LogLevel.Information)]
    [TestCase(501, 200, true, LogLevel.Warning)]
    [TestCase(501, 503, true, LogLevel.Error)]
    public async Task SlowThresholdDoesNotDuplicateOrDowngrade(int elapsed, int status, bool slow, LogLevel level)
    {
        var clock = new Clock();
        var log = new Capture();
        await Invoke(new DefaultHttpContext(), c =>
        {
            c.Response.StatusCode = status;
            clock.Milliseconds = elapsed;
            return Task.CompletedTask;
        }, log, clock);
        var entry = log.Entries.Single();
        Assert.That(entry.Fields["durationMs"], Is.EqualTo(elapsed));
        Assert.That(entry.Fields["isSlow"], Is.EqualTo(slow));
        Assert.That(entry.Level, Is.EqualTo(level));
    }

    [TestCase(false, false, false)]
    [TestCase(false, true, false)]
    [TestCase(true, false, false)]
    [TestCase(false, false, true)]
    public void FailuresRethrowWithoutExposingDetails(bool cancelled, bool timeout, bool started)
    {
        var marker = Guid.NewGuid().ToString("N");
        var context = new DefaultHttpContext();
        context.Request.Method = marker;
        context.RequestAborted = new CancellationToken(cancelled);
        if (started) context.Features.Set<IHttpResponseFeature>(new StartedResponse { StatusCode = 202 });
        Exception failure = cancelled || timeout ? new OperationCanceledException(marker) : new InvalidOperationException(marker);
        var log = new Capture();
        Assert.That(Assert.CatchAsync(() => Invoke(context, _ => throw failure, log)), Is.SameAs(failure));
        var entry = log.Entries.Single();
        Assert.That(entry.Level, Is.EqualTo(cancelled ? LogLevel.Debug : LogLevel.Error));
        Assert.That(entry.Fields["outcome"], Is.EqualTo(cancelled ? "Cancelled" : "Failed"));
        Assert.That(entry.Fields["statusCode"], Is.EqualTo(started ? 202 : (int?)null));
        Assert.That(entry.Fields.Values.OfType<string>().Any(v => v.Contains(marker)), Is.False);
    }

    [TestCase("/api/health", 200, 0)]
    [TestCase("/api/health", 503, 1)]
    [TestCase("/hubs/game", 200, 0)]
    [TestCase("/hubs/game/negotiate", 200, 1)]
    public async Task FiltersByEndpointAndStatus(string route, int status, int expected)
    {
        var context = new DefaultHttpContext();
        context.SetEndpoint(new RouteEndpoint(_ => Task.CompletedTask, RoutePatternFactory.Parse(route), 0, null, null));
        context.Response.StatusCode = status;
        var log = new Capture();
        await Invoke(context, _ => Task.CompletedTask, log);
        Assert.That(log.Entries, Has.Count.EqualTo(expected));
    }

    [Test]
    public void RejectsNonPositiveThreshold()
    {
        var settings = new ConfigurationManager { ["Logging:HttpRequests:SlowRequestThresholdMs"] = "0" };
        var services = new ServiceCollection().AddSingleton<IConfiguration>(settings);
        services.AddHttpRequestLogging();
        using var provider = services.BuildServiceProvider();
        Assert.Throws<OptionsValidationException>(() => _ = provider.GetRequiredService<IOptions<HttpRequestLoggingOptions>>().Value);
    }
}
