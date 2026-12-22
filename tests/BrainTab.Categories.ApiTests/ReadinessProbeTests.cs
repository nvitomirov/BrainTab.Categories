using System.Net;
using System.Text;
using BrainTab.Categories.Api.HealthChecks;
using NUnit.Framework;

namespace BrainTab.Categories.ApiTests;

public class ReadinessProbeTests
{
    private const string Ready = """{"status":"ready","revision":"unknown"}""";

    [TestCase(200, "application/json", Ready, true)]
    [TestCase(202, "application/json", Ready, false)]
    [TestCase(503, "application/json", Ready, false)]
    [TestCase(200, "text/html", "<html>Loading</html>", false)]
    [TestCase(200, "text/html", Ready, false)]
    [TestCase(200, "application/json", "{", false)]
    [TestCase(200, "application/json", "null", false)]
    [TestCase(200, "application/json", """{"status":"unavailable","revision":"unknown"}""", false)]
    [TestCase(200, "application/json", """{"status":"ready"}""", false)]
    [TestCase(200, "application/json", """{"status":"ready","revision":null}""", false)]
    [TestCase(200, "application/json", """{"status":"ready","revision":" "}""", false)]
    [TestCase(200, "application/json", """{"status":"ready","revision":"typo"}""", false)]
    [TestCase(200, "application/json", """{"status":"ready","revision":"0123456789abcdef0123456789abcdef0123456g"}""", false)]
    [TestCase(200, "application/json", """{"status":"ready","revision":"0123456789abcdef0123456789abcdef01234567"}""", true)]
    [TestCase(200, "application/json", """{"status":"ready","revision":"0123456789ABCDEF0123456789ABCDEF01234567"}""", true)]
    public async Task ChecksHttpStatusMediaTypeAndBody(int code, string mediaType, string body, bool expected)
    {
        using var response = new HttpResponseMessage((HttpStatusCode)code)
        {
            Content = new StringContent(body, Encoding.UTF8, mediaType)
        };
        Assert.That(await ReadinessProbe.IsReadyAsync(response), Is.EqualTo(expected));
    }
}
