using System.Net;
using System.Text.Json;
using BrainTab.Categories.Api.Observability.Logging;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using NUnit.Framework;
using Serilog;
using Serilog.Core;
using Serilog.Events;

namespace BrainTab.Categories.ApiTests;

[NonParallelizable]
public class ExceptionLoggingTests
{
    [Test]
    public void OutputSinkReceivesOnlySanitizedEventData()
    {
        var marker = Guid.NewGuid().ToString("N");
        var destination = new CapturingSink();
        using var logger = new LoggerConfiguration()
            .WriteTo.Sink(new HostLogging.SanitizingSink("Testing", "api", destination))
            .CreateLogger();
        var error = new InvalidOperationException(marker, new Exception(marker));
        error.Data["secret"] = marker;
        logger.ForContext("serviceName", marker)
            .ForContext("commandName", marker)
            .ForContext("payload", new { password = marker }, destructureObjects: true)
            .Error(error, "Raw data {text}", marker);

        var entry = destination.Entry!;
        Assert.That(entry.Exception, Is.Null);
        Assert.That(entry.MessageTemplate.Text, Is.EqualTo("{eventName}"));
        Assert.That(entry.RenderMessage(), Does.Not.Contain(marker));
        Assert.That(entry.Properties.Values.Any(value => value.ToString().Contains(marker)), Is.False);
        Assert.That(entry.Properties["errorType"], Is.EqualTo(new ScalarValue("InvalidOperationException")));
    }

    private sealed class CapturingSink : ILogEventSink
    {
        public LogEvent? Entry { get; private set; }
        public void Emit(LogEvent logEvent) => Entry = logEvent;
    }

    [TestCase(true)]
    [TestCase(false)]
    public void EfQueryDiagnosticsDeferToOwningBoundaryOnlyWithinItsScope(bool owned)
    {
        var destination = new CapturingSink();
        using var logger = new LoggerConfiguration()
            .WriteTo.Sink(new HostLogging.SanitizingSink("Testing", "api", destination))
            .CreateLogger();
        var query = logger.ForContext("SourceContext", "Microsoft.EntityFrameworkCore.Query")
            .ForContext("EventId", 10100);
        if (owned) query = query.ForContext("requestId", Guid.NewGuid());
        query.Error(new InvalidOperationException(), "Failed while reading a query");
        Assert.That(destination.Entry is null, Is.EqualTo(owned));
    }

    [TestCase(false)]
    [TestCase(true)]
    public async Task KestrelPreservesStartedStatusAndAbortsFailedResponse(bool disconnect)
    {
        var marker = Guid.NewGuid().ToString("N");
        var original = Console.Out;
        using var output = new StringWriter();
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var headersReceived = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Configuration["Logging:ApplicationLevel"] = "Debug";
            using var logger = HostLogging.Configure(builder);
            builder.Services.AddHttpRequestLogging();
            await using var app = builder.Build();
            app.UseRouting();
            app.UseMiddleware<HttpRequestLoggingMiddleware>();
            app.UseMiddleware<RequestExceptionMiddleware>();
            app.MapGet("/stream", async (HttpContext context) =>
            {
                context.Response.StatusCode = 202;
                await context.Response.WriteAsync("prefix", deadline.Token);
                await context.Response.Body.FlushAsync(deadline.Token);
                if (disconnect)
                    await Task.Delay(Timeout.InfiniteTimeSpan, context.RequestAborted);
                await headersReceived.Task.WaitAsync(deadline.Token);
                throw new InvalidOperationException(marker);
            });
            await app.StartAsync(deadline.Token);
            using var client = new HttpClient(new SocketsHttpHandler { MaxResponseDrainSize = 0 });
            using (var response = await client.GetAsync(app.Urls.Single() + "/stream",
                HttpCompletionOption.ResponseHeadersRead, deadline.Token))
            {
                Assert.That((int)response.StatusCode, Is.EqualTo(202));
                headersReceived.SetResult();
                if (!disconnect)
                    Assert.CatchAsync<HttpRequestException>(async () => await response.Content.ReadAsStringAsync(deadline.Token));
            }

            while (!output.ToString().Contains("HttpRequestCompleted"))
                await Task.Delay(20, deadline.Token);
            await app.StopAsync(deadline.Token);
        }
        finally { Console.SetOut(original); }

        var json = output.ToString();
        Assert.That(json, Does.Not.Contain(marker));
        var events = json.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line)).ToArray();
        var completion = events.Single(e => e.GetProperty("eventName").GetString() == "HttpRequestCompleted");
        Assert.That(completion.GetProperty("statusCode").GetInt32(), Is.EqualTo(202));
        Assert.That(completion.GetProperty("outcome").GetString(), Is.EqualTo(disconnect ? "Cancelled" : "Failed"));
        Assert.That(events.Count(e => e.GetProperty("eventName").GetString() == "RequestFailed"), Is.EqualTo(disconnect ? 0 : 1));
    }

    [TestCase(true, false)]
    [TestCase(false, false)]
    [TestCase(true, true)]
    public async Task UnexpectedFailureHasOneDiagnosticAndSafeResponse(bool completionEnabled, bool timeout)
    {
        var marker = Guid.NewGuid().ToString("N");
        Exception error = timeout ? new TimeoutException(marker) :
            new InvalidOperationException(marker, new Exception(marker));
        error.Data["private"] = marker;
        var authentication = new Mock<IAuthenticationService>();
        authentication.Setup(service => service.AuthenticateAsync(It.IsAny<HttpContext>(), It.IsAny<string>()))
            .ThrowsAsync(error);
        using var output = new StringWriter();
        var original = Console.Out;
        JsonElement problem;
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            {
                builder.UseSetting("Logging:HttpRequests:Enabled", completionEnabled.ToString());
                builder.ConfigureServices(services => services.AddSingleton(authentication.Object));
            });
            using var client = factory.CreateClient();
            using var response = await client.GetAsync("/api/profile?marker=" + marker);
            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.InternalServerError));
            Assert.That(response.Content.Headers.ContentType?.MediaType, Is.EqualTo("application/problem+json"));
            var body = await response.Content.ReadAsStringAsync();
            Assert.That(body, Does.Not.Contain(marker));
            problem = JsonSerializer.Deserialize<JsonElement>(body);
        }
        finally { Console.SetOut(original); }

        Assert.That(problem.GetProperty("errorCode").GetString(), Is.EqualTo("internal_error"));
        Assert.That(output.ToString(), Does.Not.Contain(marker));
        var entries = output.ToString().Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line)).ToArray();
        var failure = entries.Single(e => e.GetProperty("eventName").GetString() == "RequestFailed");
        Assert.That(failure.GetProperty("requestId").GetGuid(), Is.EqualTo(problem.GetProperty("requestId").GetGuid()));
        Assert.That(failure.GetProperty("errorCode").GetString(), Is.EqualTo(timeout ? "operation_timeout" : "internal_error"));
        var completions = entries.Where(e => e.GetProperty("eventName").GetString() == "HttpRequestCompleted").ToArray();
        Assert.That(completions, Has.Length.EqualTo(completionEnabled ? 1 : 0));
        if (completionEnabled)
        {
            Assert.That(completions[0].GetProperty("statusCode").GetInt32(), Is.EqualTo(500));
            Assert.That(completions[0].GetProperty("requestId").GetGuid(), Is.EqualTo(failure.GetProperty("requestId").GetGuid()));
            Assert.That(completions[0].TryGetProperty("errorType", out _), Is.False);
        }
    }
}
