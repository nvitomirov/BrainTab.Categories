using System.Diagnostics.Metrics;
using System.Text.Json;
using System.Threading.RateLimiting;
using BrainTab.Categories.Api.Deployment;
using OpenTelemetry;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;

namespace BrainTab.Categories.Api.Endpoints;

internal sealed class ClientDiagnostics : IDisposable
{
    internal const string MeterName = "BrainTab.Categories.Client";
    private readonly Meter meter = new(MeterName);
    private readonly Counter<long> events;
    private readonly Histogram<double> milliseconds;
    private readonly Histogram<double> layoutShift;
    private readonly FixedWindowRateLimiter limiter = new(new FixedWindowRateLimiterOptions
    {
        PermitLimit = 120,
        Window = TimeSpan.FromMinutes(1),
        QueueLimit = 0
    });

    private readonly MeterProvider? pilot;

    public ClientDiagnostics(IConfiguration configuration)
    {
        // The disposable PR network receives only this meter. Do not attach
        // an OTLP exporter to the host's HTTP, database or runtime instruments.
        if (configuration.GetValue<bool>("Diagnostics:SyntheticExport") &&
            configuration["Observability:Traffic"] == "synthetic")
        {
            pilot = Sdk.CreateMeterProviderBuilder()
                .SetResourceBuilder(ResourceBuilder.CreateEmpty().AddService("client-pilot",
                    serviceVersion: DeploymentHosting.Revision(configuration), autoGenerateServiceInstanceId: false))
                .AddMeter(MeterName)
                .AddOtlpExporter(options => options.Endpoint = new Uri("http://collector:4317"))
                .Build();
        }

        events = meter.CreateCounter<long>("client_events_total");
        milliseconds = meter.CreateHistogram<double>("client_duration_milliseconds", "ms");
        layoutShift = meter.CreateHistogram<double>("client_layout_shift");
    }

    public static async Task<IResult> ReceiveAsync(HttpRequest request, ClientDiagnostics receiver,
        IConfiguration configuration, CancellationToken cancellationToken)
    {
        if (!request.HasJsonContentType()) return Results.StatusCode(415);
        if (request.Headers.TryGetValue("Sec-Fetch-Site", out var site) && site != "same-origin")
            return Results.StatusCode(403);
        using var lease = receiver.limiter.AttemptAcquire();
        if (!lease.IsAcquired) return Results.StatusCode(429);
        const int limit = 4096;
        if (request.ContentLength > limit) return Results.StatusCode(413);
        var buffer = new byte[limit + 1];
        var length = await request.Body.ReadAtLeastAsync(buffer, buffer.Length, false, cancellationToken);
        if (length > limit) return Results.StatusCode(413);
        try
        {
            using var document = JsonDocument.Parse(buffer.AsMemory(0, length), new JsonDocumentOptions { MaxDepth = 4 });
            var root = document.RootElement;
            var revision = DeploymentHosting.Revision(configuration);
            if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 2 ||
                !root.TryGetProperty("revision", out var build) || build.ValueKind != JsonValueKind.String ||
                revision == "unknown" || build.GetString() != revision ||
                !root.TryGetProperty("events", out var items) || items.ValueKind != JsonValueKind.Array ||
                items.GetArrayLength() is < 1 or > 8) return Results.BadRequest();

            // Validate the entire batch before recording even one measurement.
            var samples = new List<(string Name, double? Value)>();
            foreach (var item in items.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("name", out var key) ||
                    key.ValueKind != JsonValueKind.String) return Results.BadRequest();
                var name = key.GetString()!;
                var fields = item.EnumerateObject().Count();
                if (name is "round.answer_save_failed" or "signalr.resync_failed")
                {
                    if (fields != 1) return Results.BadRequest();
                    samples.Add((name, null));
                    continue;
                }
                if (name is not ("performance.lcp" or "performance.inp" or "performance.cls" or
                    "signalr.recovery_succeeded" or "signalr.recovery_failed" or
                    "signalr.recovery_replaced" or "signalr.recovery_cancelled" or
                    "signalr.delivery_received" or "signalr.delivery_displayed" or
                    "signalr.reconnected" or "signalr.resync_completed") || fields != 2 ||
                    !item.TryGetProperty("value", out var value) || value.ValueKind != JsonValueKind.Number ||
                    !value.TryGetDouble(out var number) || !double.IsFinite(number) || number is < 0 or > 86400000)
                    return Results.BadRequest();
                samples.Add((name, number));
            }
            foreach (var (name, value) in samples)
            {
                var tag = new KeyValuePair<string, object?>("event", name);
                receiver.events.Add(1, tag);
                if (value is double observation)
                {
                    if (name == "performance.cls") receiver.layoutShift.Record(observation);
                    else receiver.milliseconds.Record(observation, tag);
                }
            }
            return Results.StatusCode(202);
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }
    }

    public void Dispose()
    {
        limiter.Dispose();
        pilot?.Dispose();
        meter.Dispose();
    }
}
